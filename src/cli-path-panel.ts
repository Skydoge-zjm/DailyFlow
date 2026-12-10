// 应用设置：启动方式、悬浮窗策略、命令行与 AI 助手
import { invoke } from "@tauri-apps/api/core";
import { el } from "./ui-shared.ts";
import { openSheet } from "./sheet.ts";

interface CliPathStatus {
  executableDirectory: string;
  inCurrentPath: boolean;
  inUserPath: boolean;
}

export function openCliPathPanel(): void {
  let statusValue: CliPathStatus | null = null;
  let busy = false;
  const isPreview = !("__TAURI__" in window);

  const statusDot = el("span", { class: "status-dot", "aria-hidden": "true" });
  const statusLabel = el("strong", {}, "检查中");
  const statusText = el("p", { role: "status", "aria-live": "polite" }, "正在检测 PATH…");
  const statusLine = el("div", { class: "status-line" }, statusDot, el("div", {}, statusLabel, statusText));
  const directoryValue = el("code", {}, "检测后显示");
  const checkButton = el("button", { type: "button", class: "btn btn-sm", onclick: () => void checkPath() }, "检测状态");
  const addButton = el("button", { type: "button", class: "btn btn-sm btn-primary", onclick: () => void addToPath() }, "加入用户 PATH");

  const autostart = el("input", { class: "switch", type: "checkbox", name: "autostart", "aria-label": "登录 Windows 时启动 DailyFlow" });
  autostart.checked = window.__dailyflow.data.settings.autostart;
  autostart.addEventListener("change", async () => {
    const requested = autostart.checked;
    autostart.disabled = true;
    const saved = await window.__dailyflow.saveSettings({ autostart: requested });
    if (!saved) autostart.checked = window.__dailyflow.data.settings.autostart;
    autostart.disabled = false;
  });

  const widgetPolicy = document.createElement("select");
  widgetPolicy.name = "widget-policy";
  widgetPolicy.setAttribute("aria-label", "悬浮窗启动策略");
  widgetPolicy.append(new Option("记住上次状态", "last_state"), new Option("每次启动都显示", "always"), new Option("只在主动打开时显示", "manual"));
  widgetPolicy.value = window.__dailyflow.data.settings.widget_policy;
  widgetPolicy.addEventListener("change", async () => {
    widgetPolicy.disabled = true;
    const policy = widgetPolicy.value as "always" | "last_state" | "manual";
    try {
      const saved = await window.__dailyflow.saveSettings({
        widget_policy: policy,
        ...(policy !== "last_state" && { widget_visible: policy === "always" }),
      });
      if (!saved) widgetPolicy.value = window.__dailyflow.data.settings.widget_policy;
    } finally {
      widgetPolicy.disabled = false;
      widgetPolicy.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });

  function setBusy(value: boolean): void {
    busy = value;
    checkButton.disabled = busy;
    addButton.disabled = busy || statusValue?.inUserPath === true;
    addButton.textContent = statusValue?.inUserPath ? "已加入用户 PATH" : "一键配置";
  }

  function showStatus(status: CliPathStatus): void {
    statusValue = status;
    directoryValue.textContent = status.executableDirectory;
    statusLine.classList.remove("is-error");
    statusDot.classList.remove("is-ready");
    if (status.inUserPath) {
      statusLabel.textContent = "已配置";
      statusText.textContent = "新开的终端和 AI 助手可以直接运行 dailyflow。";
      statusDot.classList.add("is-ready");
    } else if (status.inCurrentPath) {
      statusLabel.textContent = "当前可用";
      statusText.textContent = "当前程序环境可以运行，但还没有写入用户 PATH。";
    } else {
      statusLabel.textContent = "未配置";
      statusText.textContent = "将应用目录加入当前用户 PATH，终端即可直接调用。";
    }
    setBusy(false);
  }

  function showPreviewStatus(): void {
    statusValue = null;
    statusLabel.textContent = "预览模式";
    statusText.textContent = "浏览器预览不会访问 Windows PATH；打包应用中可检测和配置。";
    directoryValue.textContent = "仅桌面应用可用";
    checkButton.disabled = true;
    addButton.disabled = true;
  }

  function showError(error: unknown): void {
    statusValue = null;
    statusLabel.textContent = "检测失败";
    statusLine.classList.add("is-error");
    statusDot.classList.remove("is-ready");
    statusText.textContent = `请稍后重试：${String(error)}`;
    setBusy(false);
  }

  async function checkPath(): Promise<void> {
    if (isPreview) {
      showPreviewStatus();
      return;
    }
    setBusy(true);
    statusText.textContent = "正在检测 PATH…";
    try {
      showStatus(await invoke<CliPathStatus>("fe_cli_path_status"));
    } catch (error) {
      showError(error);
    }
  }

  async function addToPath(): Promise<void> {
    if (isPreview) {
      showPreviewStatus();
      return;
    }
    setBusy(true);
    statusText.textContent = "正在写入当前用户 PATH…";
    try {
      showStatus(await invoke<CliPathStatus>("fe_cli_path_add"));
      if (statusValue?.inUserPath) statusText.textContent = "配置完成。请重新打开终端后运行 dailyflow。";
    } catch (error) {
      showError(error);
    }
  }

  openSheet({
    title: "应用设置",
    kicker: "DailyFlow",
    focus: checkButton,
    body: () => [
      el("p", { class: "sheet-lead" }, "管理 DailyFlow 的启动方式、悬浮窗行为，以及终端和 AI 助手的访问方式。"),
      el(
        "section",
        { class: "sheet-section" },
        el("h3", {}, "启动与悬浮窗"),
        el(
          "label",
          { class: "setting-row" },
          el("span", { class: "setting-copy" }, el("strong", {}, "登录 Windows 时启动"), el("small", {}, "打开电脑后自动运行 DailyFlow")),
          autostart,
        ),
        el(
          "div",
          { class: "setting-row" },
          el("span", { class: "setting-copy" }, el("strong", {}, "悬浮窗启动策略"), el("small", {}, "决定 DailyFlow 启动时是否显示今日悬浮窗")),
          widgetPolicy,
        ),
      ),
      el(
        "section",
        { class: "sheet-section" },
        el("h3", {}, "命令行与 AI"),
        statusLine,
        el("div", { class: "kv" }, el("span", {}, "安装目录"), directoryValue),
        el("div", { class: "setting-row" }, checkButton, addButton),
        el("p", { class: "form-hint" }, "只修改当前用户环境变量，不需要管理员权限。配置后请重新打开终端。"),
      ),
    ],
    actions: (close) => [el("span", { class: "spacer" }), el("button", { type: "button", class: "btn", onclick: close }, "关闭")],
  });
  void checkPath();
}
