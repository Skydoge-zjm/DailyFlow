//! One in-memory conversation for the widget. Claude owns the CLI calls and session transcript.
mod claude;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::windows::WIDGET_LABEL;

#[derive(Default)]
pub struct Chat(Mutex<Conversation>);

#[derive(Default)]
struct Conversation {
    view: Snapshot,
    session: Option<String>,
    cancel: Option<Arc<AtomicBool>>,
}

#[derive(Clone, Default, Serialize)]
pub struct Snapshot {
    revision: u64,
    turns: Vec<Turn>,
    status: Option<&'static str>,
}

#[derive(Clone, Serialize)]
struct Turn {
    question: String,
    answer: String,
    failed: bool,
}

fn check_widget(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != WIDGET_LABEL {
        return Err("仅悬浮窗可以使用此会话".into());
    }
    Ok(())
}

fn publish(app: &AppHandle, chat: &mut Conversation) {
    chat.view.revision += 1;
    let _ = app.emit_to(WIDGET_LABEL, "widget-chat", &chat.view);
}

#[tauri::command]
pub fn fe_chat_state(window: WebviewWindow, chat: tauri::State<Chat>) -> Result<Snapshot, String> {
    check_widget(&window)?;
    Ok(chat.0.lock().unwrap().view.clone())
}

#[tauri::command]
pub fn fe_chat_reset(window: WebviewWindow, chat: tauri::State<Chat>) -> Result<(), String> {
    check_widget(&window)?;
    let mut chat = chat.0.lock().unwrap();
    if chat.cancel.is_some() {
        return Err("请先停止当前请求".into());
    }
    chat.session = None;
    chat.view.turns.clear();
    publish(window.app_handle(), &mut chat);
    Ok(())
}

#[tauri::command]
pub fn fe_chat_stop(window: WebviewWindow, chat: tauri::State<Chat>) -> Result<(), String> {
    check_widget(&window)?;
    let mut chat = chat.0.lock().unwrap();
    if let Some(cancel) = &chat.cancel {
        cancel.store(true, Ordering::Release);
        chat.view.status = Some("正在停止…");
        publish(window.app_handle(), &mut chat);
    }
    Ok(())
}

#[tauri::command]
pub fn fe_chat_send(
    window: WebviewWindow,
    chat: tauri::State<Chat>,
    message: String,
) -> Result<(), String> {
    check_widget(&window)?;
    let question = message.trim().to_owned();
    if question.is_empty() || question.chars().count() > 4000 {
        return Err("请输入 1 到 4000 个字符".into());
    }
    let mut chat = chat.0.lock().unwrap();
    if chat.cancel.is_some() {
        return Err("Claude 正在处理上一条消息".into());
    }
    let app = window.app_handle().clone();
    let session = chat.session.clone();
    let stop = Arc::new(AtomicBool::new(false));
    let cancel = stop.clone();
    let prompt = question.clone();
    std::thread::Builder::new()
        .name("widget-claude".into())
        .spawn(move || {
            let result = claude::run(&prompt, session.as_deref(), &stop, |status| {
                let state = app.state::<Chat>();
                let mut chat = state.0.lock().unwrap();
                if !stop.load(Ordering::Acquire) && chat.view.status != Some(status) {
                    chat.view.status = Some(status);
                    publish(&app, &mut chat);
                }
            });
            let state = app.state::<Chat>();
            let mut chat = state.0.lock().unwrap();
            chat.cancel = None;
            chat.view.status = None;
            let (answer, failed) = match result {
                Ok((answer, id)) => {
                    chat.session = Some(id);
                    (answer, false)
                }
                Err(error) => (error, true),
            };
            if let Some(turn) = chat.view.turns.last_mut() {
                turn.answer = answer;
                turn.failed = failed;
            }
            publish(&app, &mut chat);
        })
        .map_err(|e| format!("启动后台任务失败：{e}"))?;
    // The worker takes this same lock before publishing, including on early failure.
    chat.cancel = Some(cancel);
    chat.view.status = Some("正在启动 Claude Code…");
    if chat.view.turns.len() >= 30 {
        chat.view.turns.remove(0);
    }
    chat.view.turns.push(Turn {
        question,
        answer: String::new(),
        failed: false,
    });
    publish(window.app_handle(), &mut chat);
    Ok(())
}
