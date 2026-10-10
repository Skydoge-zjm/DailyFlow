import { invoke } from "@tauri-apps/api/core";
import "./main-note.ts";
import "./main-widget.ts";
import {
  renderApp,
  el,
  openTaskEditor,
  handleWorkspaceShortcut,
} from "./ui.ts";
import type { RenderOpts } from "./ui.ts";
import { applyTheme, sanitizeThemeOverrides } from "./themes.ts";
import type { CommandResult, Data, Note, Settings, SyncStatus, Task, Habit, HabitRecord, SleepPlan, SleepRecord } from "./types.ts";
import { closeOnboarding, openOnboarding } from "./onboarding.ts";
import { enhanceCustomSelects, observeCustomSelects } from "./custom-select.ts";

export {};

declare global {
  interface Window {
    __dailyflow: {
      data: Data;
      selected: string;
      saveSettings: (patch: Partial<Settings>) => Promise<boolean>;
      call: (args: string[]) => Promise<CommandResult>;
      rerender: (preserveChrome?: boolean) => void;
      toast: (msg: string, isErr?: boolean) => void;
      undoToast: (msg: string, onUndo: () => Promise<void>) => void;
      syncStatus: SyncStatus;
      newNote: () => Promise<void>;
    };
  }
}

const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  theme_preset: "classic-dark",
  theme_overrides: {},
  sticky_opacity: 0.92,
  autostart: false,
  widget_visible: false,
  widget_pinned: true,
  widget_policy: "last_state",
  onboarding_completed: false,
  widget_x: 0,
  widget_y: 0,
  widget_w: 236,
  widget_h: 300,
  widget_monitor: "",
};

// 主窗口逻辑（body[data-view] 缺省为 main）
const appEl = document.getElementById("app")!;

let data: Data = { version: 5, tasks: [], projects: [], notes: [], habits: [], habit_records: [], sleep_plans: [], sleep_records: [], settings: { ...DEFAULT_SETTINGS } };
let hasLoadedData = false;
let dataRevision = 0;
let reloadGeneration = 0;
let selectedDate = todayStr();
let toastTimer: number | undefined;
let syncStatus: SyncStatus = { state: "synced", attempt: 0 };
let currentRenderOpts: RenderOpts | undefined;
const previewMode = new URLSearchParams(location.search).has("preview");

function normSettings(s: Partial<Settings> | undefined): Settings {
  return { ...DEFAULT_SETTINGS, ...(s || {}), theme_overrides: sanitizeThemeOverrides(s?.theme_overrides) };
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function previewData(): Data {
  const today = todayStr();
  const tasks: Task[] = [
    { id: "preview-1", title: "整理本周项目进展", notes: "发给团队的版本", date: today, start: "09:30", end: "10:15", done: false, priority: "high", kind: "normal", quadrant: "q1", repeat: "none", remind_at: "09:30", tags: ["工作"], created_at: "", completed_at: null },
    { id: "preview-2", title: "午间散步 20 分钟", notes: "离开屏幕，换个节奏", date: today, start: "12:30", end: null, done: true, priority: "low", kind: "normal", quadrant: "q4", repeat: "daily", remind_at: "12:30", tags: ["生活"], created_at: "", completed_at: today },
    { id: "preview-3", title: "阅读产品反馈并标注重点", notes: "", date: today, start: "15:00", end: "16:00", done: false, priority: "normal", kind: "normal", quadrant: "q2", repeat: "none", remind_at: "15:00", tags: ["研究"], created_at: "", completed_at: null },
    { id: "preview-4", title: "准备周五演示稿", notes: "", date: today, start: null, end: null, done: false, priority: "normal", kind: "deadline", quadrant: "q1", repeat: "none", tags: ["重要"], created_at: "", completed_at: null },
    { id: "preview-5", title: "建立每周复盘习惯", notes: "", date: "", start: null, end: null, done: false, priority: "low", kind: "goal", quadrant: "q2", repeat: "none", tags: [], created_at: "", completed_at: null },
  ];
  const habits: Habit[] = [
    {
      id: "preview-habit-1", title: "喝水", notes: "保持规律补水",
      rules: [{ effective_from: today, start_date: today, schedule: { kind: "daily" }, metric: { kind: "count", target: 8, unit: "杯" }, active: true }],
      reminders: ["10:00", "14:00", "18:00"], archived: false, created_at: "", updated_at: "",
    },
    {
      id: "preview-habit-2", title: "阅读", notes: "", rules: [{ effective_from: today, start_date: today, schedule: { kind: "weekdays", days: [1, 3, 5] }, metric: { kind: "duration", target: 30, unit: "分钟" }, active: true }],
      reminders: ["21:00"], archived: false, created_at: "", updated_at: "",
    },
  ];
  const habit_records: HabitRecord[] = [
    { id: "preview-record-1", habit_id: "preview-habit-1", scheduled_date: today, value: 5, metric: { kind: "count", target: 8, unit: "杯" }, recorded_at: "", completed_at: null, is_backfill: false, entries: [{ value: 5, recorded_at: "", is_backfill: false, note: "" }] },
  ];
  return {
    version: 5,
    settings: { ...DEFAULT_SETTINGS },
    tasks,
    projects: [],
    habits,
    habit_records,
    sleep_plans: [{ id: "preview-sleep-1", title: "夜间作息", bedtime: "23:00", wake_time: "07:00", rollover_hour: 6, bedtime_reminders: ["22:30"], wake_reminders: ["07:00"], archived: false, created_at: "", updated_at: "" } as SleepPlan],
    sleep_records: [] as SleepRecord[],
    notes: [
      { id: "preview-note-1", title: "灵感收集", body: "把值得保留的想法先放在这里。", color: "yellow", x: 0, y: 0, w: 260, h: 220, pinned: false, visible: true, created_at: "", updated_at: "" },
      { id: "preview-note-2", title: "下次会议", body: "确认发布节奏和体验细节。", color: "blue", x: 0, y: 0, w: 260, h: 220, pinned: true, visible: false, created_at: "", updated_at: "" },
    ],
  };
}

function toast(msg: string, isErr = false) {
  document.querySelector(".toast")?.remove();
  const t = el("div", { class: `toast${isErr ? " error" : ""}` }, msg);
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("show"));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    t.classList.remove("show");
    setTimeout(() => t.remove(), 250);
  }, 2200);
}

/** 带撤销按钮的 toast（删除误操作恢复用） */
function undoToast(msg: string, onUndo: () => Promise<void>): void {
  document.querySelector(".toast")?.remove();
  const btn = el("button", { class: "toast-undo" }, "撤销");
  const t = el("div", { class: "toast" }, msg, btn);
  btn.addEventListener("click", () => {
    void onUndo();
    t.remove();
  });
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add("show"));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    t.classList.remove("show");
    setTimeout(() => t.remove(), 250);
  }, 5000);
}

function previewHabitFlag(args: string[], name: string): string {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || "" : "";
}

function previewHabitSchedule(value: string): Habit["rules"][number]["schedule"] {
  if (value.startsWith("every:")) return { kind: "every_n_days", interval: Number(value.slice(6)) || 1 };
  if (value.startsWith("weekdays:")) return { kind: "weekdays", days: value.slice(9).split(",").map(Number).filter((day) => day >= 1 && day <= 7) };
  if (value.startsWith("monthly:")) return { kind: "monthly", day: Number(value.slice(8)) || 1 };
  return { kind: "daily" };
}

function previewHabitCall(args: string[]): CommandResult {
  const sub = args[1] || "";
  const today = todayStr();
  if (sub === "add") {
    const start = previewHabitFlag(args, "start") || today;
    const metric = previewHabitFlag(args, "metric") === "duration" ? "duration" : previewHabitFlag(args, "metric") === "event" ? "event" : "count";
    const habit: Habit = {
      id: `preview-habit-${Date.now()}`,
      title: args[2] || "未命名习惯",
      notes: previewHabitFlag(args, "notes"),
      rules: [{ effective_from: start, start_date: start, schedule: previewHabitSchedule(previewHabitFlag(args, "schedule")), metric: { kind: metric, target: metric === "event" ? 1 : Number(previewHabitFlag(args, "target")) || 1, unit: metric === "event" ? "" : previewHabitFlag(args, "unit") || (metric === "duration" ? "分钟" : "次") }, active: true }],
      reminders: previewHabitFlag(args, "remind").split(",").filter(Boolean),
      archived: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    data = { ...data, habits: [...data.habits, habit] };
  } else if (sub === "check" || sub === "uncheck") {
    const id = args[2];
    const date = previewHabitFlag(args, "date") || today;
    const existing = data.habit_records.find((record) => record.habit_id === id && record.scheduled_date === date);
    if (sub === "uncheck") {
      data = { ...data, habit_records: data.habit_records.filter((record) => record !== existing) };
    } else {
      const habit = data.habits.find((item) => item.id === id);
      const rule = habit?.rules.slice().reverse().find((rule) => rule.effective_from <= date);
      if (!habit || !rule) return { ok: false, error: "预览中找不到这个习惯" };
      const value = rule.metric.kind === "event" && !args.includes("--value") ? 1 : Number(previewHabitFlag(args, "value")) || 0;
      const next: HabitRecord = existing ? { ...existing, value, recorded_at: new Date().toISOString(), completed_at: value >= rule.metric.target ? new Date().toISOString() : null, entries: [...existing.entries, { value, recorded_at: new Date().toISOString(), is_backfill: date !== today, note: previewHabitFlag(args, "note") }] } : { id: `preview-record-${Date.now()}`, habit_id: id, scheduled_date: date, value, metric: rule.metric, recorded_at: new Date().toISOString(), completed_at: value >= rule.metric.target ? new Date().toISOString() : null, is_backfill: date !== today, entries: [{ value, recorded_at: new Date().toISOString(), is_backfill: date !== today, note: previewHabitFlag(args, "note") }] };
      data = { ...data, habit_records: existing ? data.habit_records.map((record) => record === existing ? next : record) : [...data.habit_records, next] };
    }
  } else if (sub === "archive" || sub === "unarchive") {
    const id = args[2];
    data = { ...data, habits: data.habits.map((habit) => habit.id === id ? { ...habit, archived: sub === "archive" } : habit) };
  } else if (sub === "delete" || sub === "del") {
    const id = args[2];
    data = { ...data, habits: data.habits.filter((habit) => habit.id !== id), habit_records: data.habit_records.filter((record) => record.habit_id !== id) };
  } else if (sub === "edit") {
    const id = args[2];
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const effectiveFrom = tomorrow.getFullYear() + "-" + String(tomorrow.getMonth() + 1).padStart(2, "0") + "-" + String(tomorrow.getDate()).padStart(2, "0");
    data = { ...data, habits: data.habits.map((habit) => {
      if (habit.id !== id) return habit;
      const latest = habit.rules[habit.rules.length - 1];
      const kind = previewHabitFlag(args, "metric") || latest.metric.kind;
      const rule = {
        ...latest, effective_from: effectiveFrom,
        start_date: previewHabitFlag(args, "start") || latest.start_date,
        schedule: args.includes("--schedule") ? previewHabitSchedule(previewHabitFlag(args, "schedule")) : latest.schedule,
        metric: { kind: kind as Habit["rules"][number]["metric"]["kind"], target: kind === "event" ? 1 : Number(previewHabitFlag(args, "target")) || latest.metric.target, unit: kind === "event" ? "" : kind === "duration" ? "分钟" : previewHabitFlag(args, "unit") || latest.metric.unit },
      };
      return { ...habit, title: previewHabitFlag(args, "title") || habit.title,
        notes: args.includes("--notes") ? previewHabitFlag(args, "notes") : habit.notes,
        reminders: args.includes("--remind") ? previewHabitFlag(args, "remind").split(",").filter(Boolean) : habit.reminders,
        rules: [...habit.rules.filter((rule) => rule.effective_from < effectiveFrom), rule] };
    }) };
  }
  render(true);
  return { ok: true, data: {} };
}

function previewSleepCall(args: string[]): CommandResult {
  const sub = args[1] || "";
  const today = todayStr();
  const now = new Date().toISOString().slice(0, 19);
  if (sub === "add") {
    const plan: SleepPlan = { id: `preview-sleep-${Date.now()}`, title: args[2] || "夜间作息", bedtime: previewHabitFlag(args, "bedtime") || "23:00", wake_time: previewHabitFlag(args, "wake") || "07:00", rollover_hour: 6, bedtime_reminders: previewHabitFlag(args, "remind-bedtime").split(",").filter(Boolean), wake_reminders: previewHabitFlag(args, "remind-wake").split(",").filter(Boolean), archived: false, created_at: now, updated_at: now };
    data = { ...data, sleep_plans: [...data.sleep_plans, plan] };
  } else {
    const id = args[2];
    const plan = data.sleep_plans.find((item) => item.id === id);
    if (!plan) return { ok: false, error: "预览中找不到这个作息项目" };
    const date = previewHabitFlag(args, "date") || today;
    const existing = data.sleep_records.find((record) => record.plan_id === id && record.sleep_date === date);
    if (sub === "start") {
      const next = existing ? { ...existing, fell_asleep_at: now, updated_at: now } : { id: `preview-sleep-record-${Date.now()}`, plan_id: id, sleep_date: date, fell_asleep_at: now, woke_at: null, note: "", is_backfill: date !== today, created_at: now, updated_at: now };
      data = { ...data, sleep_records: existing ? data.sleep_records.map((record) => record === existing ? next : record) : [...data.sleep_records, next] };
    } else if (sub === "wake") {
      if (!existing) return { ok: false, error: "预览中还没有入睡记录" };
      data = { ...data, sleep_records: data.sleep_records.map((record) => record === existing ? { ...record, woke_at: now, updated_at: now } : record) };
    } else if (sub === "log") {
      const next = { id: existing?.id || `preview-sleep-record-${Date.now()}`, plan_id: id, sleep_date: date, fell_asleep_at: previewHabitFlag(args, "asleep"), woke_at: previewHabitFlag(args, "wake"), note: previewHabitFlag(args, "note"), is_backfill: true, created_at: existing?.created_at || now, updated_at: now };
      data = { ...data, sleep_records: existing ? data.sleep_records.map((record) => record === existing ? next : record) : [...data.sleep_records, next] };
    } else if (sub === "edit") {
      data = { ...data, sleep_plans: data.sleep_plans.map((item) => item.id === id ? { ...item, title: previewHabitFlag(args, "title") || item.title, bedtime: previewHabitFlag(args, "bedtime") || item.bedtime, wake_time: previewHabitFlag(args, "wake") || item.wake_time } : item) };
    } else if (sub === "archive" || sub === "unarchive") {
      data = { ...data, sleep_plans: data.sleep_plans.map((item) => item.id === id ? { ...item, archived: sub === "archive" } : item) };
    } else if (sub === "delete" || sub === "del") {
      data = { ...data, sleep_plans: data.sleep_plans.filter((item) => item.id !== id), sleep_records: data.sleep_records.filter((record) => record.plan_id !== id) };
    }
  }
  render(true);
  return { ok: true, data: {} };
}

async function call(args: string[]): Promise<CommandResult> {
  if (previewMode && args[0] === "habit") return previewHabitCall(args);
  if (previewMode && args[0] === "sleep") return previewSleepCall(args);
  const res = await invoke<CommandResult>("fe_call", { args });
  if (!res.ok) toast(res.error || "操作失败", true);
  return res;
}

async function createNote(): Promise<void> {
  await call(["note", "add", "（在这里写下内容）"]);
}

async function reload(): Promise<void> {
  const generation = ++reloadGeneration;
  const revision = dataRevision;
  try {
    const next = previewMode ? previewData() : await invoke<Data>("fe_load_ui");
    if (generation !== reloadGeneration || revision !== dataRevision) return;
    data = next;
    hasLoadedData = true;
    render();
  } catch (error) {
    if (generation !== reloadGeneration || revision !== dataRevision) return;
    console.error("读取 DailyFlow 数据失败", error);
    if (hasLoadedData) {
      toast("读取数据失败，请检查数据文件后重试", true);
    } else {
      appEl.replaceChildren(el("div", { class: "data-load-error", role: "alert" }, "无法读取 DailyFlow 数据，请检查数据文件后重启应用。"));
    }
  }
}

/** 应用主题：preset CSS + overrides → document；明暗切换 body[data-theme] */
function applyThemeNow(): void {
  const s = normSettings(data.settings);
  applyTheme(s.theme_preset || "classic-dark", s.theme, s.theme_overrides);
}

async function persistSettings(patch: Partial<Settings>): Promise<boolean> {
  const next = normSettings({ ...data.settings, ...patch });
  const safePatch = "theme_overrides" in patch
    ? { ...patch, theme_overrides: next.theme_overrides }
    : patch;
  try {
    if (!previewMode) await invoke("fe_save_settings", { patch: safePatch });
    data.settings = next;
    render();
    return true;
  } catch {
    applyThemeNow();
    render();
    window.__dailyflow?.toast("设置保存失败，请稍后重试", true);
    return false;
  }
}

function render(preserveChrome = false): void {
  const active = document.activeElement;
  let restoreFocus: { key: string; selection?: [number, number] } | undefined;
  if (active instanceof HTMLElement && appEl.contains(active) && active.dataset.focusKey) {
    const selection =
      active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === "text")
        ? [active.selectionStart, active.selectionEnd] as const
        : undefined;
    restoreFocus = {
      key: active.dataset.focusKey,
      ...(selection && selection[0] !== null && selection[1] !== null
        ? { selection: [selection[0], selection[1]] as [number, number] }
        : {}),
    };
  }
  applyThemeNow();
  const opts: RenderOpts = {
    data,
    selectedDate,
    onSelectDate: (d) => {
      selectedDate = d;
      if (window.__dailyflow) window.__dailyflow.selected = d;
      render();
    },
    onCall: call,
    onSettings: persistSettings,
    onOpenNote: async (note: Note) => {
      const result = await call(["note", "show", note.id]);
      if (!result.ok) return;
      await invoke("fe_note_window", { id: note.id, note: note as unknown as Record<string, unknown> });
    },
    syncStatus,
    onNewNote: createNote,
  };
  currentRenderOpts = opts;
  renderApp(appEl, opts, preserveChrome);
  enhanceCustomSelects(appEl);
  if (!previewMode && !data.settings.onboarding_completed) openOnboarding();
  else closeOnboarding();
  if (restoreFocus) {
    const next = appEl.querySelector<HTMLElement>(`[data-focus-key="${restoreFocus.key}"]`);
    next?.focus({ preventScroll: true });
    if (next instanceof HTMLInputElement && restoreFocus.selection) {
      next.setSelectionRange(...restoreFocus.selection);
    } else if (next instanceof HTMLTextAreaElement && restoreFocus.selection) {
      next.setSelectionRange(...restoreFocus.selection);
    }
  }
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
}

function focusElement(selector: string): void {
  const element = document.querySelector<HTMLElement>(selector);
  element?.focus({ preventScroll: true });
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.select();
}

function handleAppShortcut(event: KeyboardEvent): void {
  const key = event.key.toLowerCase();
  const editing = isTextEditingTarget(event.target);
  if (event.ctrlKey && !event.altKey && !event.metaKey && key === "k") {
    event.preventDefault();
    focusElement(".quick-add-title");
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.metaKey && key === "f") {
    event.preventDefault();
    focusElement(".task-search");
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.metaKey && event.shiftKey && key === "n" && !editing) {
    event.preventDefault();
    void createNote();
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.metaKey && key === "enter") {
    const form = event.target instanceof HTMLElement ? event.target.closest("form") : null;
    if (form) {
      event.preventDefault();
      form.requestSubmit();
    }
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && ["1", "2", "3", "4"].includes(key) && !editing) {
    event.preventDefault();
    handleWorkspaceShortcut(Number(key));
  }
}

// ---------- 事件 ----------
window.addEventListener("DOMContentLoaded", async () => {
  // widget / note 子窗口有自己的入口模块；主逻辑只在主窗口跑
  if (new URLSearchParams(location.search).has("view") || new URLSearchParams(location.search).has("note")) {
    return;
  }

  window.addEventListener("keydown", handleAppShortcut);
  observeCustomSelects();
  window.__dailyflow = {
    get data() {
      return data;
    },
    selected: selectedDate,
    saveSettings: persistSettings,
    call,
    rerender: (preserveChrome = false) => render(preserveChrome),
    toast,
    undoToast,
    get syncStatus() { return syncStatus; },
    newNote: createNote,
  };

  if (previewMode) {
    await reload();
    return;
  }

  // Apply the newest UI snapshot once per frame when writes arrive together.
  // @ts-expect-error Tauri event API
  const { listen } = window.__TAURI__.event;
  let rafPending = false;
  await listen("sync-status", (evt: { payload: SyncStatus }) => {
    syncStatus = {
      state: evt.payload?.state === "retrying" ? "retrying" : "synced",
      attempt: Number(evt.payload?.attempt || 0),
      code: (evt.payload as SyncStatus)?.code,
      message: evt.payload?.message,
    };
    render();
  });
  await listen("data-changed", (evt: { payload: Data }) => {
    dataRevision += 1;
    reloadGeneration += 1;
    data = evt.payload;
    hasLoadedData = true;
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        render();
      });
    }
  });
  await listen("widget-edit-task", async (evt: { payload: { id: string } }) => {
    await reload();
    const task = data.tasks.find((item) => item.id === evt.payload?.id);
    if (!task || !currentRenderOpts) {
      toast("找不到这个任务，数据可能已更新", true);
      return;
    }
    if (task.date) {
      selectedDate = task.date;
      render();
    }
    openTaskEditor(task, currentRenderOpts);
  });
  await reload();
});
