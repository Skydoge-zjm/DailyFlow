import { invoke } from "@tauri-apps/api/core";
import "./main-note.ts";
import "./main-widget.ts";
import { renderApp, el, handleWorkspaceShortcut, setWorkspace, type WorkspaceMode } from "./ui.ts";
import type { RenderOpts } from "./ui.ts";
import { openTaskEditor } from "./task-editor.ts";
import { applyTheme, sanitizeThemeOverrides } from "./themes.ts";
import type { CommandResult, Data, Habit, HabitRecord, Note, Project, Settings, SleepPlan, SleepRecord, SyncStatus, Task } from "./types.ts";
import { closeOnboarding, openOnboarding } from "./onboarding.ts";
import { enhanceCustomSelects, observeCustomSelects } from "./custom-select.ts";
import { toast, undoToast } from "./toast.ts";
import { hasOpenSheet } from "./sheet.ts";
import { addDays, todayStr } from "./dates.ts";

export {};

declare global {
  interface Window {
    __dailyflow: {
      data: Data;
      selected: string;
      saveSettings: (patch: Partial<Settings>) => Promise<boolean>;
      call: (args: string[]) => Promise<CommandResult>;
      rerender: () => void;
      toast: (msg: string, isErr?: boolean) => void;
      undoToast: (msg: string, onUndo: () => Promise<void>) => void;
      syncStatus: SyncStatus;
      newNote: () => Promise<void>;
      setWorkspace: (mode: WorkspaceMode) => void;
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
const params = new URLSearchParams(location.search);
const previewMode = params.has("preview");

let data: Data = { version: 5, tasks: [], projects: [], notes: [], habits: [], habit_records: [], sleep_plans: [], sleep_records: [], settings: { ...DEFAULT_SETTINGS } };
let hasLoadedData = false;
let dataRevision = 0;
let reloadGeneration = 0;
let selectedDate = todayStr();
let syncStatus: SyncStatus = { state: "synced", attempt: 0 };
let currentRenderOpts: RenderOpts | undefined;

function normSettings(s: Partial<Settings> | undefined): Settings {
  return { ...DEFAULT_SETTINGS, ...(s || {}), theme_overrides: sanitizeThemeOverrides(s?.theme_overrides) };
}

// ---------- 预览模式（?preview）：浏览器里用示例数据看界面 ----------
function previewData(): Data {
  const today = todayStr();
  const tomorrow = addDays(today, 1);
  const yesterday = addDays(today, -1);
  const project: Project = {
    id: "preview-project-1",
    name: "发布 2.0",
    description: "把演示、文档和安装包串成一条可以推进的线。",
    archived: false,
    created_at: "",
    updated_at: "",
  };
  const base = { created_at: "", completed_at: null, repeat_parent_id: null } as const;
  const tasks: Task[] = [
    { ...base, id: "preview-1", title: "整理本周项目进展", notes: "发给团队的版本，先列结论再列细节。", date: today, start: "09:30", end: "10:15", done: false, priority: "high", kind: "normal", quadrant: "q1", repeat: "none", remind_at: "09:30", tags: ["工作"], project_id: project.id },
    { ...base, id: "preview-2", title: "午间散步 20 分钟", notes: "离开屏幕，换个节奏。", date: today, start: "12:30", end: null, done: true, priority: "low", kind: "normal", quadrant: "q4", repeat: "daily", remind_at: "12:30", tags: ["生活"], completed_at: today },
    { ...base, id: "preview-6", title: "和设计师确认悬浮窗尺寸", notes: "", date: today, start: "12:45", end: "13:30", done: false, priority: "normal", kind: "normal", quadrant: "q3", repeat: "none", tags: ["工作"] },
    { ...base, id: "preview-3", title: "阅读产品反馈并标注重点", notes: "", date: today, start: "15:00", end: "16:00", done: false, priority: "normal", kind: "normal", quadrant: "q2", repeat: "none", remind_at: "15:00", tags: ["研究"] },
    { ...base, id: "preview-7", title: "订会议室", notes: "", date: today, start: null, end: null, done: false, priority: "normal", kind: "normal", quadrant: "q3", repeat: "none", tags: [] },
    { ...base, id: "preview-8", title: "回复客户邮件", notes: "昨天没来得及处理。", date: yesterday, start: "16:00", end: null, done: false, priority: "high", kind: "normal", quadrant: "q1", repeat: "none", tags: ["工作"] },
    { ...base, id: "preview-4", title: "准备周五演示稿", notes: "", date: today, start: null, end: null, done: false, priority: "normal", kind: "deadline", quadrant: "q1", repeat: "none", tags: ["重要"] },
    { ...base, id: "preview-9", title: "提交安装包签名", notes: "", date: tomorrow, start: null, end: null, done: false, priority: "high", kind: "deadline", quadrant: "q1", repeat: "none", tags: ["发布"], project_id: project.id },
    { ...base, id: "preview-5", title: "建立每周复盘习惯", notes: "", date: "", start: null, end: null, done: false, priority: "low", kind: "goal", quadrant: "q2", repeat: "none", tags: [] },
    { ...base, id: "preview-10", title: "写发布说明", notes: "", date: tomorrow, start: "10:00", end: "11:30", done: false, priority: "normal", kind: "normal", quadrant: "q2", repeat: "none", tags: ["发布"], project_id: project.id },
    { ...base, id: "preview-11", title: "录一段 30 秒演示视频", notes: "", date: tomorrow, start: null, end: null, done: false, priority: "normal", kind: "normal", quadrant: "q2", repeat: "none", tags: ["发布"], project_id: project.id, parent_id: "preview-10" },
    { ...base, id: "preview-12", title: "核对更新日志", notes: "", date: tomorrow, start: null, end: null, done: true, priority: "low", kind: "normal", quadrant: "q4", repeat: "none", tags: [], project_id: project.id, parent_id: "preview-11", completed_at: today },
  ];
  const habits: Habit[] = [
    {
      id: "preview-habit-1", title: "喝水", notes: "保持规律补水",
      rules: [{ effective_from: today, start_date: today, schedule: { kind: "daily" }, metric: { kind: "count", target: 8, unit: "杯" }, active: true }],
      reminders: ["10:00", "14:00", "18:00"], archived: false, created_at: "", updated_at: "",
    },
    {
      id: "preview-habit-2", title: "阅读", notes: "",
      rules: [{ effective_from: today, start_date: today, schedule: { kind: "weekdays", days: [1, 3, 5] }, metric: { kind: "duration", target: 30, unit: "分钟" }, active: true }],
      reminders: ["21:00"], archived: false, created_at: "", updated_at: "",
    },
    {
      id: "preview-habit-3", title: "写晨间日志", notes: "",
      rules: [{ effective_from: today, start_date: today, schedule: { kind: "daily" }, metric: { kind: "event", target: 1, unit: "" }, active: true }],
      reminders: [], archived: false, created_at: "", updated_at: "",
    },
  ];
  const habit_records: HabitRecord[] = [
    { id: "preview-record-1", habit_id: "preview-habit-1", scheduled_date: today, value: 5, metric: { kind: "count", target: 8, unit: "杯" }, recorded_at: "", completed_at: null, is_backfill: false, entries: [{ value: 5, recorded_at: "", is_backfill: false, note: "" }] },
    { id: "preview-record-2", habit_id: "preview-habit-2", scheduled_date: today, value: 30, metric: { kind: "duration", target: 30, unit: "分钟" }, recorded_at: "", completed_at: "", is_backfill: false, entries: [{ value: 30, recorded_at: "", is_backfill: false, note: "" }] },
  ];
  return {
    version: 5,
    settings: { ...DEFAULT_SETTINGS, theme: "light", theme_preset: "classic-light", onboarding_completed: true },
    tasks,
    projects: [project],
    habits,
    habit_records,
    sleep_plans: [{ id: "preview-sleep-1", title: "夜间作息", bedtime: "23:00", wake_time: "07:00", rollover_hour: 6, bedtime_reminders: ["22:30"], wake_reminders: ["07:00"], archived: false, created_at: "", updated_at: "" } as SleepPlan],
    sleep_records: [
      { id: "preview-sleep-record-1", plan_id: "preview-sleep-1", sleep_date: yesterday, fell_asleep_at: `${yesterday}T23:40:00`, woke_at: `${today}T07:10:00`, note: "睡前看了一会儿书。", is_backfill: false, created_at: "", updated_at: "" },
    ] as SleepRecord[],
    notes: [
      { id: "preview-note-1", title: "灵感收集", body: "把值得保留的想法先放在这里。", color: "yellow", x: 0, y: 0, w: 260, h: 220, pinned: false, visible: true, created_at: "", updated_at: "" },
      { id: "preview-note-2", title: "下次会议", body: "确认发布节奏和体验细节。", color: "blue", x: 0, y: 0, w: 260, h: 220, pinned: true, visible: false, created_at: "", updated_at: "" },
    ],
  };
}

function previewFlag(args: string[], name: string): string {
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
    const start = previewFlag(args, "start") || today;
    const metric = previewFlag(args, "metric") === "duration" ? "duration" : previewFlag(args, "metric") === "event" ? "event" : "count";
    const habit: Habit = {
      id: `preview-habit-${Date.now()}`,
      title: args[2] || "未命名习惯",
      notes: previewFlag(args, "notes"),
      rules: [{ effective_from: start, start_date: start, schedule: previewHabitSchedule(previewFlag(args, "schedule")), metric: { kind: metric, target: metric === "event" ? 1 : Number(previewFlag(args, "target")) || 1, unit: metric === "event" ? "" : previewFlag(args, "unit") || (metric === "duration" ? "分钟" : "次") }, active: true }],
      reminders: previewFlag(args, "remind").split(",").filter(Boolean),
      archived: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    data = { ...data, habits: [...data.habits, habit] };
  } else if (sub === "check" || sub === "uncheck") {
    const id = args[2];
    const date = previewFlag(args, "date") || today;
    const existing = data.habit_records.find((record) => record.habit_id === id && record.scheduled_date === date);
    if (sub === "uncheck") {
      data = { ...data, habit_records: data.habit_records.filter((record) => record !== existing) };
    } else {
      const habit = data.habits.find((item) => item.id === id);
      const rule = habit?.rules.slice().reverse().find((item) => item.effective_from <= date);
      if (!habit || !rule) return { ok: false, error: "预览中找不到这个习惯" };
      const value = rule.metric.kind === "event" && !args.includes("--value") ? 1 : Number(previewFlag(args, "value")) || 0;
      const now = new Date().toISOString().slice(0, 19);
      const next: HabitRecord = existing
        ? { ...existing, value, recorded_at: now, completed_at: value >= rule.metric.target ? now : null, entries: [...existing.entries, { value, recorded_at: now, is_backfill: date !== today, note: previewFlag(args, "note") }] }
        : { id: `preview-record-${Date.now()}`, habit_id: id, scheduled_date: date, value, metric: rule.metric, recorded_at: now, completed_at: value >= rule.metric.target ? now : null, is_backfill: date !== today, entries: [{ value, recorded_at: now, is_backfill: date !== today, note: previewFlag(args, "note") }] };
      data = { ...data, habit_records: existing ? data.habit_records.map((record) => (record === existing ? next : record)) : [...data.habit_records, next] };
    }
  } else if (sub === "archive" || sub === "unarchive") {
    const id = args[2];
    data = { ...data, habits: data.habits.map((habit) => (habit.id === id ? { ...habit, archived: sub === "archive" } : habit)) };
  } else if (sub === "delete" || sub === "del") {
    const id = args[2];
    data = { ...data, habits: data.habits.filter((habit) => habit.id !== id), habit_records: data.habit_records.filter((record) => record.habit_id !== id) };
  } else if (sub === "edit") {
    const id = args[2];
    const tomorrow = addDays(today, 1);
    data = {
      ...data,
      habits: data.habits.map((habit) => {
        if (habit.id !== id) return habit;
        const latest = habit.rules[habit.rules.length - 1];
        const kind = previewFlag(args, "metric") || latest.metric.kind;
        const rule = {
          ...latest,
          effective_from: tomorrow,
          start_date: previewFlag(args, "start") || latest.start_date,
          schedule: args.includes("--schedule") ? previewHabitSchedule(previewFlag(args, "schedule")) : latest.schedule,
          metric: { kind: kind as Habit["rules"][number]["metric"]["kind"], target: kind === "event" ? 1 : Number(previewFlag(args, "target")) || latest.metric.target, unit: kind === "event" ? "" : kind === "duration" ? "分钟" : previewFlag(args, "unit") || latest.metric.unit },
        };
        return {
          ...habit,
          title: previewFlag(args, "title") || habit.title,
          notes: args.includes("--notes") ? previewFlag(args, "notes") : habit.notes,
          reminders: args.includes("--remind") ? previewFlag(args, "remind").split(",").filter(Boolean) : habit.reminders,
          rules: [...habit.rules.filter((item) => item.effective_from < tomorrow), rule],
        };
      }),
    };
  } else {
    return { ok: false, error: "预览模式不支持这个操作" };
  }
  render();
  return { ok: true, data: {} };
}

function previewSleepCall(args: string[]): CommandResult {
  const sub = args[1] || "";
  const today = todayStr();
  const now = new Date().toISOString().slice(0, 19);
  if (sub === "add") {
    const plan: SleepPlan = { id: `preview-sleep-${Date.now()}`, title: args[2] || "夜间作息", bedtime: previewFlag(args, "bedtime") || "23:00", wake_time: previewFlag(args, "wake") || "07:00", rollover_hour: 6, bedtime_reminders: previewFlag(args, "remind-bedtime").split(",").filter(Boolean), wake_reminders: previewFlag(args, "remind-wake").split(",").filter(Boolean), archived: false, created_at: now, updated_at: now };
    data = { ...data, sleep_plans: [...data.sleep_plans, plan] };
  } else {
    const id = args[2];
    const plan = data.sleep_plans.find((item) => item.id === id);
    if (!plan) return { ok: false, error: "预览中找不到这个作息项目" };
    const date = previewFlag(args, "date") || today;
    const existing = data.sleep_records.find((record) => record.plan_id === id && record.sleep_date === date);
    if (sub === "start") {
      const next = existing ? { ...existing, fell_asleep_at: now, updated_at: now } : { id: `preview-sleep-record-${Date.now()}`, plan_id: id, sleep_date: date, fell_asleep_at: now, woke_at: null, note: "", is_backfill: date !== today, created_at: now, updated_at: now };
      data = { ...data, sleep_records: existing ? data.sleep_records.map((record) => (record === existing ? next : record)) : [...data.sleep_records, next] };
    } else if (sub === "wake") {
      if (!existing) return { ok: false, error: "预览中还没有入睡记录" };
      data = { ...data, sleep_records: data.sleep_records.map((record) => (record === existing ? { ...record, woke_at: now, updated_at: now } : record)) };
    } else if (sub === "log") {
      const next = { id: existing?.id || `preview-sleep-record-${Date.now()}`, plan_id: id, sleep_date: date, fell_asleep_at: previewFlag(args, "asleep"), woke_at: previewFlag(args, "wake"), note: previewFlag(args, "note"), is_backfill: true, created_at: existing?.created_at || now, updated_at: now };
      data = { ...data, sleep_records: existing ? data.sleep_records.map((record) => (record === existing ? next : record)) : [...data.sleep_records, next] };
    } else if (sub === "edit") {
      data = { ...data, sleep_plans: data.sleep_plans.map((item) => (item.id === id ? { ...item, title: previewFlag(args, "title") || item.title, bedtime: previewFlag(args, "bedtime") || item.bedtime, wake_time: previewFlag(args, "wake") || item.wake_time } : item)) };
    } else if (sub === "archive" || sub === "unarchive") {
      data = { ...data, sleep_plans: data.sleep_plans.map((item) => (item.id === id ? { ...item, archived: sub === "archive" } : item)) };
    } else if (sub === "delete" || sub === "del") {
      data = { ...data, sleep_plans: data.sleep_plans.filter((item) => item.id !== id), sleep_records: data.sleep_records.filter((record) => record.plan_id !== id) };
    } else {
      return { ok: false, error: "预览模式不支持这个操作" };
    }
  }
  render();
  return { ok: true, data: {} };
}

function previewTaskCall(args: string[]): CommandResult {
  const sub = args[1] || "";
  const today = todayStr();
  if (sub === "add") {
    const task: Task = {
      id: `preview-${Date.now()}`,
      title: args[2] || "未命名任务",
      notes: previewFlag(args, "notes"),
      date: previewFlag(args, "date") || today,
      start: previewFlag(args, "start") || null,
      end: previewFlag(args, "end") || null,
      done: false,
      priority: (previewFlag(args, "priority") || "normal") as Task["priority"],
      kind: (previewFlag(args, "kind") || "normal") as Task["kind"],
      quadrant: (previewFlag(args, "quadrant") || "q2") as Task["quadrant"],
      repeat: (previewFlag(args, "repeat") || "none") as Task["repeat"],
      remind_at: previewFlag(args, "remind") || null,
      tags: previewFlag(args, "tags") ? previewFlag(args, "tags").split(",") : [],
      created_at: new Date().toISOString(),
      completed_at: null,
      project_id: previewFlag(args, "project") || null,
      parent_id: previewFlag(args, "parent") || null,
    };
    data = { ...data, tasks: [...data.tasks, task] };
  } else if (sub === "toggle" || sub === "done" || sub === "undone") {
    const id = args[2];
    data = { ...data, tasks: data.tasks.map((task) => (task.id === id ? { ...task, done: sub === "toggle" ? !task.done : sub === "done" } : task)) };
  } else if (sub === "delete") {
    data = { ...data, tasks: data.tasks.filter((task) => task.id !== args[2]) };
  } else if (sub === "clear-done") {
    const date = args[2];
    const removed = data.tasks.filter((task) => task.done && (!date || task.date === date));
    data = { ...data, tasks: data.tasks.filter((task) => !removed.includes(task)) };
    return { ok: true, data: { removed: removed.length, deleted_ids: removed.map((task) => task.id), retained_with_children: 0 } };
  } else {
    return { ok: false, error: "预览模式不支持这个操作" };
  }
  render();
  return { ok: true, data: {} };
}

async function call(args: string[]): Promise<CommandResult> {
  if (previewMode) {
    const result = args[0] === "habit" ? previewHabitCall(args) : args[0] === "sleep" ? previewSleepCall(args) : args[0] === "task" ? previewTaskCall(args) : { ok: false, error: "预览模式不支持这个操作" };
    if (!result.ok) toast(result.error || "操作失败", true);
    return result;
  }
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
    toast("设置保存失败，请稍后重试", true);
    return false;
  }
}

function render(): void {
  applyThemeNow();
  const opts: RenderOpts = {
    data,
    selectedDate,
    onSelectDate: (date) => {
      selectedDate = date;
      if (window.__dailyflow) window.__dailyflow.selected = date;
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
  renderApp(appEl, opts);
  enhanceCustomSelects(appEl);
  if (!data.settings.onboarding_completed) openOnboarding();
  else closeOnboarding();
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
  const plainCtrl = event.ctrlKey && !event.altKey && !event.metaKey;
  if (plainCtrl && key === "enter") {
    const form = event.target instanceof HTMLElement ? event.target.closest("form") : null;
    if (form) {
      event.preventDefault();
      form.requestSubmit();
    }
    return;
  }
  if (!plainCtrl || hasOpenSheet()) return;
  if (key === "k") {
    event.preventDefault();
    focusElement(".capture-input");
  } else if (key === "f") {
    event.preventDefault();
    focusElement(".task-search");
  } else if (key === "n" && event.shiftKey && !editing) {
    event.preventDefault();
    void createNote();
  } else if (!event.shiftKey && ["1", "2", "3", "4"].includes(key) && !editing) {
    event.preventDefault();
    handleWorkspaceShortcut(Number(key));
  }
}

// ---------- 事件 ----------
window.addEventListener("DOMContentLoaded", async () => {
  // widget / note 子窗口有自己的入口模块；主逻辑只在主窗口跑
  if (params.has("view") || params.has("note")) return;

  window.addEventListener("keydown", handleAppShortcut);
  observeCustomSelects();
  window.__dailyflow = {
    get data() {
      return data;
    },
    selected: selectedDate,
    saveSettings: persistSettings,
    call,
    rerender: () => render(),
    toast,
    undoToast,
    get syncStatus() {
      return syncStatus;
    },
    newNote: createNote,
    setWorkspace,
  };

  if (previewMode) {
    // 预览参数：?preview&mode=projects&theme=dark&preset=warm-journal&date=2026-12-12&onboarding
    data = previewData();
    const theme = params.get("theme");
    if (theme === "light" || theme === "dark") data.settings.theme = theme;
    if (params.get("preset")) data.settings.theme_preset = params.get("preset")!;
    if (params.get("date")) selectedDate = params.get("date")!;
    if (params.has("onboarding")) data.settings.onboarding_completed = false;
    hasLoadedData = true;
    render();
    const mode = params.get("mode");
    if (mode === "day" || mode === "projects" || mode === "matrix" || mode === "habits") setWorkspace(mode);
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
