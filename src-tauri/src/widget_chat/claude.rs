use serde_json::Value;
use std::env;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const INSTRUCTIONS: &str = include_str!("../widget-claude.txt");
const TIMEOUT: Duration = Duration::from_secs(180);

fn executable() -> Result<PathBuf, String> {
    let path = env::var_os("PATH").unwrap_or_default();
    let local_bin = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(|home| PathBuf::from(home).join(".local").join("bin"));
    env::split_paths(&path)
        .chain(local_bin)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(if cfg!(windows) { "claude.exe" } else { "claude" }))
        .find(|file| file.is_file())
        .ok_or_else(|| "未找到 Claude Code。请安装并登录 Claude Code，确认终端可以运行 claude 后重启 DailyFlow。".into())
}

fn command(cli_dir: &Path, home: &Path, session: Option<&str>) -> Result<Command, String> {
    let mut cmd = Command::new(executable()?);
    let cwd = home.join("widget-chat");
    std::fs::create_dir_all(&cwd).map_err(|e| format!("创建对话目录失败：{e}"))?;
    let path = env::var_os("PATH").unwrap_or_default();
    let path = env::join_paths(std::iter::once(cli_dir.to_owned()).chain(env::split_paths(&path)))
        .map_err(|e| format!("无法配置 DailyFlow CLI 路径：{e}"))?;
    // Do not open a terminal or use a shell to launch Claude. Only the fixed
    // instructions and a session ID go on its command line. Input goes to stdin.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    }
    cmd.current_dir(cwd)
        .env("DAILYFLOW_HOME", home)
        .env("PATH", path)
        .args(["-p", "--output-format", "stream-json", "--verbose"])
        .args([
            "--safe-mode",
            "--strict-mcp-config",
            "--disable-slash-commands",
        ])
        .args(["--permission-mode", "dontAsk", "--tools", "Bash"])
        .args(["--allowedTools", "Bash(dailyflow *)"])
        .args(["--system-prompt", INSTRUCTIONS])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(id) = session {
        cmd.args(["--resume", id]);
    }
    Ok(cmd)
}

pub(super) fn run(
    question: &str,
    session: Option<&str>,
    stop: &AtomicBool,
    status: impl Fn(&'static str) + Send,
) -> Result<(String, String), String> {
    let exe = env::current_exe().map_err(|e| format!("无法定位 DailyFlow：{e}"))?;
    let home = std::path::absolute(crate::app_paths()).map_err(|e| e.to_string())?;
    let cli_dir = exe.parent().ok_or("无法定位 DailyFlow CLI 目录")?;
    let cmd = command(cli_dir, &home, session)?;
    execute(cmd, question, stop, status)
}

fn execute(
    mut cmd: Command,
    question: &str,
    stop: &AtomicBool,
    status: impl Fn(&'static str) + Send,
) -> Result<(String, String), String> {
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 Claude Code 失败：{e}"))?;
    #[cfg(windows)]
    let job = match attach_job(&child) {
        Ok(job) => job,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("无法管理 Claude Code 进程：{e}"));
        }
    };
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let start = Instant::now();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            let now = chrono::Local::now().format("%Y-%m-%d %H:%M %a");
            let _ = writeln!(stdin, "本地时间 {now}\n用户消息：{question}");
        });
        let output = scope.spawn(move || read_reply(BufReader::new(stdout), status));
        // Drain diagnostics without forwarding raw logs, prompts or local paths to the widget.
        let diagnostic = scope.spawn(move || {
            let mut hint = None;
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                hint = hint.or_else(|| error_hint(&line));
            }
            hint
        });
        let exit = loop {
            match child.try_wait() {
                Ok(Some(exit)) => break Ok(exit),
                Err(e) => break Err(format!("Claude Code 运行失败：{e}")),
                Ok(None) => {}
            }
            if stop.load(Ordering::Acquire) {
                break Err("已停止。已执行的操作仍会保留。".into());
            }
            if start.elapsed() >= TIMEOUT {
                break Err("Claude Code 请求超时，请核对待办后再试。".into());
            }
            std::thread::sleep(Duration::from_millis(80));
        };
        #[cfg(windows)]
        drop(job);
        if exit.is_err() {
            let _ = child.kill();
            let _ = child.wait();
        }
        let exit = exit?;
        let reply = output.join().map_err(|_| "读取回复失败")?;
        let hint = diagnostic.join().ok().flatten();
        match reply {
            Some(Ok(result)) if exit.success() => Ok(result),
            Some(Err(message)) => Err(message),
            _ => Err(hint
                .unwrap_or("Claude Code 没有返回有效结果，请检查登录和网络，核对待办后再试。")
                .into()),
        }
    })
}

fn error_hint(detail: &str) -> Option<&'static str> {
    let text = detail.to_ascii_lowercase();
    if text.contains("not logged in")
        || text.contains("authentication")
        || text.contains("/login")
        || text.contains("invalid api key")
    {
        Some("Claude Code 登录失效，请在终端运行 claude 完成登录。")
    } else if text.contains("unknown option") {
        Some("当前 Claude Code 不支持所需参数，请更新 Claude Code。")
    } else if text.contains("no conversation found") {
        Some("无法恢复会话，请点右上角新建对话。")
    } else if text.contains("git-bash") {
        Some("Claude Code 未找到 Git Bash，请检查 Git for Windows 安装。")
    } else {
        None
    }
}

type Reply = Result<(String, String), String>;

fn read_reply(input: impl BufRead, status: impl Fn(&'static str)) -> Option<Reply> {
    let mut reply = None;
    for line in input.lines().map_while(Result::ok) {
        let Ok(event) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        match event["type"].as_str() {
            Some("system") if event["subtype"] == "init" => status("正在理解你的消息…"),
            Some("assistant")
                if event["message"]["content"]
                    .as_array()
                    .is_some_and(|blocks| blocks.iter().any(|b| b["type"] == "tool_use")) =>
            {
                status("正在调用 DailyFlow…")
            }
            Some("user") => status("正在整理结果…"),
            Some("result") => {
                let answer = event["result"].as_str().unwrap_or_default().trim();
                let id = event["session_id"].as_str().unwrap_or_default();
                if event["permission_denials"]
                    .as_array()
                    .is_some_and(|d| !d.is_empty())
                {
                    reply = Some(Err("Claude Code 未获准执行部分操作，请核对待办。".into()));
                } else if event["is_error"] == true || event["subtype"] != "success" {
                    reply = error_hint(answer).map(|msg| Err(msg.into()));
                } else if !answer.is_empty() && !id.is_empty() {
                    reply = Some(Ok((answer.to_owned(), id.to_owned())));
                }
            }
            _ => {}
        }
    }
    reply
}

// Closing the last job handle also stops any Bash / CLI descendants on cancellation or app exit.
#[cfg(windows)]
fn attach_job(child: &std::process::Child) -> std::io::Result<std::os::windows::io::OwnedHandle> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::*;
    // SAFETY: the new job handle is owned exactly once. Both handles and the fixed-size
    // limit structure remain valid for the duration of the synchronous Windows calls.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            raw,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        Ok(job)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn record(kind: &str, body: Value) -> String {
        let mut value = serde_json::Map::new();
        value.insert("type".into(), kind.into());
        value.extend(body.as_object().unwrap().clone());
        Value::Object(value).to_string()
    }

    #[test]
    fn extracts_actual_stream_json_result_and_statuses() {
        let statuses = std::cell::RefCell::new(Vec::new());
        let input = [
            record("system", serde_json::json!({"subtype":"init"})),
            record("assistant", serde_json::json!({"message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"dailyflow day tomorrow"}}]}})),
            record("user", serde_json::json!({"message":{"content":[{"type":"tool_result","content":"命令成功"}]}})),
            record("result", serde_json::json!({"subtype":"success","is_error":false,"result":"明天 15:00 开会。","session_id":"11111111-1111-4111-8111-111111111111"})),
        ].join("\n");
        let result = read_reply(Cursor::new(input), |status| {
            statuses.borrow_mut().push(status)
        })
        .unwrap()
        .unwrap();
        assert_eq!(result.0, "明天 15:00 开会。");
        assert_eq!(result.1, "11111111-1111-4111-8111-111111111111");
        assert_eq!(
            *statuses.borrow(),
            ["正在理解你的消息…", "正在调用 DailyFlow…", "正在整理结果…"]
        );
    }

    #[test]
    fn does_not_claim_success_when_cli_permission_is_denied() {
        let input = record(
            "result",
            serde_json::json!({
                "subtype":"success","is_error":false,"result":"已完成","session_id":"11111111-1111-4111-8111-111111111111",
                "permission_denials":[{"tool_name":"Bash","tool_input":{"command":"other.exe"}}]
            }),
        );
        assert_eq!(
            read_reply(Cursor::new(input), |_| {}).unwrap(),
            Err("Claude Code 未获准执行部分操作，请核对待办。".into())
        );
    }

    #[test]
    fn maps_login_and_expired_session_errors_without_exposing_cli_logs() {
        assert_eq!(
            error_hint("authentication failed"),
            Some("Claude Code 登录失效，请在终端运行 claude 完成登录。")
        );
        assert_eq!(
            error_hint("No conversation found"),
            Some("无法恢复会话，请点右上角新建对话。")
        );
        assert_eq!(error_hint("sensitive diagnostic output"), None);
    }
}
