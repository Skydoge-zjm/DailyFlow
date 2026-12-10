// 首次启动引导：一张车票，存根上印着日期，内容是悬浮窗策略
import { el } from "./ui-shared.ts";
import { monthDay, todayStr } from "./dates.ts";
import { openSheet, type SheetHandle } from "./sheet.ts";

let selectedPolicy: "always" | "last_state" | "manual" = "last_state";
let handle: SheetHandle | undefined;

export function closeOnboarding(): void {
  handle?.close();
  handle = undefined;
}

export function openOnboarding(): void {
  if (handle) return;
  selectedPolicy = window.__dailyflow.data.settings.widget_policy || "last_state";

  const choices = el("div", { class: "onboarding-choices", role: "radiogroup", "aria-label": "悬浮窗启动策略" });
  const options: Array<["always" | "last_state" | "manual", string, string]> = [
    ["last_state", "记住上次状态", "你显示过它，它就会继续显示；隐藏后下次保持隐藏。"],
    ["always", "每次启动都显示", "打开 DailyFlow 时自动显示今日悬浮窗。"],
    ["manual", "只在我主动打开时显示", "应用启动时保持安静，需要时从托盘或主窗口打开。"],
  ];
  for (const [value, title, description] of options) {
    const input = el("input", { type: "radio", name: "widget-policy", value });
    input.checked = selectedPolicy === value;
    const label = el(
      "label",
      { class: `choice${input.checked ? " is-selected" : ""}` },
      input,
      el("span", { class: "choice-mark", "aria-hidden": "true" }),
      el("span", { class: "choice-copy" }, el("strong", {}, title), el("small", {}, description)),
    );
    input.addEventListener("change", () => {
      if (!input.checked) return;
      selectedPolicy = value;
      for (const node of choices.querySelectorAll(".choice")) node.classList.remove("is-selected");
      label.classList.add("is-selected");
    });
    choices.append(label);
  }

  const key = (...parts: Array<string | HTMLElement>) => el("div", {}, ...parts);
  const kbd = (text: string) => el("kbd", {}, text);
  const completeButton = el("button", { type: "button", class: "btn btn-primary" }, "开始使用");
  completeButton.addEventListener("click", async () => {
    completeButton.disabled = true;
    const saved = await window.__dailyflow.saveSettings({
      widget_policy: selectedPolicy,
      widget_visible: selectedPolicy !== "manual",
      onboarding_completed: true,
    });
    if (saved) closeOnboarding();
    else completeButton.disabled = false;
  });

  handle = openSheet({
    title: "让今天的安排清楚可见",
    kicker: "欢迎使用",
    className: "onboarding",
    dismissable: false,
    focus: completeButton,
    banner: el(
      "div",
      { class: "onboarding-stub" },
      el("div", { class: "brand", "aria-hidden": "true" }, el("i")),
      el("strong", {}, "DailyFlow"),
      el("span", {}, monthDay(todayStr())),
    ),
    body: () => [
      el("p", { class: "sheet-lead" }, "任务、项目、桌面便签和 AI 助手都可以使用同一份本地数据。先选择你希望如何使用今日悬浮窗。"),
      el("section", { class: "sheet-section" }, el("h3", {}, "悬浮窗启动策略"), choices),
      el(
        "div",
        { class: "onboarding-keys" },
        el("strong", {}, "常用快捷键"),
        key(kbd("Ctrl"), " + ", kbd("K"), " 快速添加"),
        key(kbd("Ctrl"), " + ", kbd("F"), " 搜索"),
        key(kbd("Ctrl"), " + ", kbd("1"), " – ", kbd("4"), " 切换工作区"),
        key(kbd("Esc"), " 关闭弹层"),
      ),
    ],
    actions: () => [el("span", { class: "spacer" }), completeButton],
  });
}
