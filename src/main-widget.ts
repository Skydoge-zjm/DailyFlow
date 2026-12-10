// 今日悬浮窗：URL ?view=widget
// 一张缩略的时刻表：左栏时间、右栏标题，下面一行随时添加。
import { invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { applyTheme } from "./themes.ts";
import { el } from "./ui-shared.ts";
import { icon } from "./icons.ts";
import { addDays, todayStr, weekdayOf } from "./dates.ts";
import { parseQuickAdd } from "./quick-parse.ts";
import type { Data, Task } from "./types.ts";

export {};

interface WidgetData {
  overdue: Task[];
  moreOverdue: Task[];
  tasks: Task[];
  completed: Task[];
  deadlines: Task[];
  moreDeadlines: Task[];
  goals: Task[];
  moreGoals: Task[];
  done: number;
  total: number;
}

let listEl: HTMLElement;
let footEl: HTMLElement;
let summaryEl: HTMLElement;
let addInput: HTMLInputElement;
let headSub: HTMLElement;
let dateEl: HTMLElement;
let pinButton: HTMLButtonElement | undefined;
let currentData: WidgetData = {
  overdue: [], moreOverdue: [], tasks: [], completed: [], deadlines: [],
  moreDeadlines: [], goals: [], moreGoals: [], done: 0, total: 0,
};
let saving = false;
let closeActiveTaskMenu: (() => void) | undefined;
let toastTimer: number | undefined;
let completedExpanded = false;
let moreOverdueExpanded = false;
let moreDeadlinesExpanded = false;
let moreGoalsExpanded = false;
let dataRevision = 0;
let reloadGeneration = 0;
let loadErrorShown = false;
let reloadFrame: number | undefined;
let pendingData: Data | undefined;

window.addEventListener("DOMContentLoaded", async () => {
  if (new URLSearchParams(location.search).get("view") !== "widget") return;
  document.body.dataset.view = "widget";
  document.documentElement.dataset.view = "widget";
  build();

  // Apply the newest snapshot once per frame when several writes arrive together.
  // @ts-expect-error Tauri event API
  const { listen } = window.__TAURI__.event;
  await listen("data-changed", (evt: { payload: Data }) => {
    dataRevision += 1;
    reloadGeneration += 1;
    pendingData = evt.payload;
    if (reloadFrame === undefined) {
      reloadFrame = requestAnimationFrame(() => {
        reloadFrame = undefined;
        const data = pendingData;
        pendingData = undefined;
        if (data) apply(data);
      });
    }
  });
  await reload();
});

async function reload() {
  if (saving) return; // 避免保存中覆盖输入
  const generation = ++reloadGeneration;
  const revision = dataRevision;
  try {
    const d = await invoke<Data>("fe_load_ui");
    if (generation === reloadGeneration && revision === dataRevision) {
      loadErrorShown = false;
      apply(d);
    }
  } catch (error) {
    if (generation !== reloadGeneration || revision !== dataRevision) return;
    console.error("读取 DailyFlow 数据失败", error);
    if (!loadErrorShown) {
      loadErrorShown = true;
      showWidgetToast("读取数据失败，请检查数据文件后重试");
    }
  }
}

function apply(d: Data) {
  const today = todayStr();
  const todayItems = d.tasks
    .filter((t) => t.date === today && t.kind !== "goal")
    .sort((a, b) => (a.start ?? "99:99").localeCompare(b.start ?? "99:99") || a.id.localeCompare(b.id));
  const overdueItems = d.tasks
    .filter((t) => !t.done && t.kind !== "goal" && t.date !== "" && t.date < today)
    .sort((a, b) => a.date.localeCompare(b.date) || priorityRank(b) - priorityRank(a) || (a.start ?? "99:99").localeCompare(b.start ?? "99:99"));
  const futureDeadlines = d.tasks
    .filter((t) => t.kind === "deadline" && !t.done && t.date > today)
    .sort((a, b) => a.date.localeCompare(b.date) || priorityRank(b) - priorityRank(a) || a.id.localeCompare(b.id));
  const nearDeadlineHorizon = addDays(today, 7);
  const nearDeadlines = futureDeadlines.filter((t) => t.date <= nearDeadlineHorizon);
  const laterDeadlines = futureDeadlines.filter((t) => t.date > nearDeadlineHorizon);
  const openGoals = d.tasks
    .filter((t) => t.kind === "goal" && !t.done)
    .sort((a, b) => (a.date || "9999-99-99").localeCompare(b.date || "9999-99-99") || priorityRank(b) - priorityRank(a) || a.id.localeCompare(b.id));
  currentData = {
    overdue: overdueItems.slice(0, 3),
    moreOverdue: overdueItems.slice(3),
    tasks: todayItems.filter((t) => !t.done),
    completed: todayItems.filter((t) => t.done),
    deadlines: nearDeadlines.slice(0, 3),
    moreDeadlines: [...nearDeadlines.slice(3), ...laterDeadlines],
    goals: openGoals.slice(0, 3),
    moreGoals: openGoals.slice(3),
    done: todayItems.filter((t) => t.done).length,
    total: todayItems.length,
  };
  render();
  pinButton?.classList.toggle("pinned", d.settings.widget_pinned);
  applyTheme(d.settings.theme_preset || "classic-dark", d.settings.theme, d.settings.theme_overrides || {});
}

function priorityRank(task: Task): number {
  return task.priority === "high" ? 2 : task.priority === "low" ? 0 : 1;
}

function build() {
  const app = document.getElementById("app")!;

  // 头部（拖拽区）
  const head = el("div", { class: "widget-head" });
  dateEl = el("span", { class: "w-date" });
  headSub = el("span", { class: "w-sub" });
  const liveDot = el("span", { class: "widget-live-dot", title: "实时同步中" });

  const pinBtn = mkBtn(icon("pin", 15), "置顶开关", async () => {
    const pinned = !pinBtn.classList.contains("pinned");
    try {
      await invoke("fe_widget_pin", { pinned });
      pinBtn.classList.toggle("pinned", pinned);
    } catch {
      // Keep the visual state aligned with the persisted setting.
    }
  });
  const mainBtn = mkBtn(icon("open", 15), "打开主窗口", () => invoke("fe_show_main", {}));
  const closeBtn = mkBtn(icon("close", 15), "隐藏悬浮窗", async () => {
    await flushBoundsSave();
    await invoke("fe_widget_close", {});
  });
  pinButton = pinBtn;
  head.append(liveDot, el("div", { class: "widget-head-stack" }, dateEl, headSub), el("span", { class: "spacer" }), pinBtn, mainBtn, closeBtn);
  head.addEventListener("mousedown", (e) => {
    if ((e.target as HTMLElement).closest(".widget-btn")) return;
    invoke("fe_widget_drag", {});
  });

  listEl = el("div", { class: "widget-list" });

  // 底部：快速添加 + 进度
  footEl = el("div", { class: "w-foot" });
  addInput = el("input", { type: "text", placeholder: "添加待办 · 明天 9:30 开会", "aria-label": "快速添加待办", autocomplete: "off" });
  addInput.addEventListener("input", () => addInput.setCustomValidity(""));
  addInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      void quickAdd();
    }
  });
  const addBtn = el("button", { type: "button", title: "添加", "aria-label": "添加待办", onclick: () => void quickAdd() }, icon("plus", 16));
  summaryEl = el("div", { class: "w-summary" });
  footEl.append(el("div", { class: "w-addrow" }, addInput, addBtn), summaryEl);

  const resize = el("div", { class: "widget-resize" });
  resize.addEventListener("mousedown", (e) => {
    e.stopPropagation();
    // @ts-expect-error Tauri window API
    window.__TAURI__.window.getCurrentWindow().startResizeDragging('SouthEast');
  });

  app.append(el("div", { class: "widget" }, head, listEl, footEl), resize);

  const nativeWindow = getCurrentWindow();
  void nativeWindow.onMoved(scheduleBoundsSave).catch(() => undefined);
  void nativeWindow.onResized(scheduleBoundsSave).catch(() => undefined);

  async function quickAdd() {
    const raw = addInput.value.trim();
    if (!raw || saving) return;
    const parsed = parseQuickAdd(raw);
    if (!parsed.title) {
      addInput.setCustomValidity("请输入待办内容");
      addInput.reportValidity();
      return;
    }
    const args = ["task", "add", parsed.title];
    if (parsed.date) args.push("--date", parsed.date);
    if (parsed.start) args.push("--start", parsed.start);

    saving = true;
    try {
      const result = await invoke<{ ok: boolean; error?: string }>("fe_call", { args });
      if (!result.ok) {
        addInput.setCustomValidity(result.error || "添加失败，请检查输入");
        addInput.reportValidity();
        return;
      }
      addInput.value = "";
      addInput.setCustomValidity("");
    } catch {
      addInput.setCustomValidity("添加失败，输入已保留，请重试");
      addInput.reportValidity();
      return;
    } finally {
      saving = false;
    }
    await reload();
  }

  let boundsSaveTimer: number | undefined;
  let lastSavedBounds = "";
  let boundsSaveChain: Promise<void> = Promise.resolve();
  function scheduleBoundsSave() {
    window.clearTimeout(boundsSaveTimer);
    boundsSaveTimer = window.setTimeout(() => {
      boundsSaveTimer = undefined;
      void saveBounds();
    }, 350);
  }
  async function flushBoundsSave() {
    window.clearTimeout(boundsSaveTimer);
    boundsSaveTimer = undefined;
    await saveBounds();
  }
  function saveBounds(): Promise<void> {
    boundsSaveChain = boundsSaveChain.then(persistBounds);
    return boundsSaveChain;
  }
  async function persistBounds(): Promise<void> {
    try {
      const [position, size, monitor] = await Promise.all([
        nativeWindow.outerPosition(),
        nativeWindow.innerSize(),
        currentMonitor(),
      ]);
      const scale = monitor?.scaleFactor || await nativeWindow.scaleFactor();
      const workAreaPosition = monitor?.workArea.position ?? { x: 0, y: 0 };
      const x = Math.round((position.x - workAreaPosition.x) / scale);
      const y = Math.round((position.y - workAreaPosition.y) / scale);
      const w = Math.round(size.width / scale);
      const h = Math.round(size.height / scale);
      const monitorId = monitor?.name?.trim() || (monitor ? `@${monitor.position.x},${monitor.position.y}` : "");
      const key = `${monitorId}|${x},${y},${w},${h}`;
      if (key === lastSavedBounds) return;
      await invoke("fe_widget_set_pos", { x, y, w, h, monitor: monitorId });
      lastSavedBounds = key;
    } catch {
      showWidgetToast("悬浮窗位置保存失败");
    }
  }

  function mkBtn(content: Node, title: string, fn: () => void): HTMLButtonElement {
    const button = el("button", { class: "widget-btn", type: "button", title, "aria-label": title });
    button.append(content);
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      fn();
    });
    return button;
  }
}

function progressTicks(done: number, total: number): HTMLElement {
  if (total <= 14) {
    return el("span", { class: "ticks", "aria-hidden": "true" }, ...Array.from({ length: total }, (_, index) => el("i", { class: index < done ? "on" : "" })));
  }
  const percentage = total ? Math.round((done / total) * 100) : 0;
  return el("span", { class: "ticks is-dense", "aria-hidden": "true" }, el("i", { class: "on", style: `width:${percentage}%` }));
}

function render() {
  dismissTaskMenu();
  const { overdue, moreOverdue, tasks, completed, deadlines, moreDeadlines, goals, moreGoals, done, total } = currentData;
  listEl.replaceChildren();
  if (!overdue.length && !moreOverdue.length && !tasks.length && !completed.length && !deadlines.length && !moreDeadlines.length && !goals.length && !moreGoals.length) {
    listEl.append(el("div", { class: "w-empty" }, el("strong", {}, "今天没有安排"), el("div", {}, "在下面写一句就能添加")));
  } else {
    if (overdue.length) {
      listEl.append(groupLabel("逾期", overdue.length, "w-group-overdue"));
      appendRows(overdue);
    }
    if (moreOverdue.length) {
      appendCollapsedGroup("更多逾期", moreOverdue, moreOverdueExpanded, (expanded) => { moreOverdueExpanded = expanded; }, "w-group-overdue");
    }
    if (tasks.length) {
      listEl.append(groupLabel("今日待办", tasks.length, ""));
      appendRows(tasks);
    }
    if (deadlines.length) {
      listEl.append(groupLabel("近期截止", deadlines.length, "w-group-deadline"));
      appendRows(deadlines);
    }
    if (moreDeadlines.length) {
      appendCollapsedGroup("更多截止", moreDeadlines, moreDeadlinesExpanded, (expanded) => { moreDeadlinesExpanded = expanded; }, "w-group-deadline");
    }
    if (goals.length) {
      listEl.append(groupLabel("长期目标", goals.length, "w-group-goal"));
      appendRows(goals);
    }
    if (moreGoals.length) {
      appendCollapsedGroup("更多目标", moreGoals, moreGoalsExpanded, (expanded) => { moreGoalsExpanded = expanded; }, "w-group-goal");
    }
    if (completed.length) {
      appendCollapsedGroup("已完成", completed, completedExpanded, (expanded) => { completedExpanded = expanded; }, "w-group-completed");
    }
  }

  const percentage = total ? Math.round((done / total) * 100) : 0;
  summaryEl.replaceChildren(el("span", {}, `${done}/${total}`), progressTicks(done, total), el("span", {}, `${percentage}%`));

  // 跨天自动更新头部日期
  const now = new Date();
  dateEl.textContent = `${now.getMonth() + 1}/${now.getDate()}`;
  headSub.textContent = `${weekdayOf(todayStr())}${total ? ` · ${done}/${total} 完成` : " · 空闲"}`;
}

function appendRows(tasks: Task[]): void {
  for (const task of tasks) listEl.append(taskRow(task));
}

function appendCollapsedGroup(
  label: string,
  tasks: Task[],
  expanded: boolean,
  setExpanded: (expanded: boolean) => void,
  tone: string,
): void {
  const items = el("div", { class: "w-group-items" });
  items.hidden = !expanded;
  const button = groupToggle(label, tasks.length, expanded, tone);
  let nextIndex = 0;
  let frame: number | undefined;

  const appendBatch = () => {
    frame = undefined;
    if (items.hidden || !items.isConnected) return;
    const batch = document.createDocumentFragment();
    const end = Math.min(nextIndex + 40, tasks.length);
    for (; nextIndex < end; nextIndex++) batch.append(taskRow(tasks[nextIndex]));
    items.append(batch);
    if (nextIndex < tasks.length) frame = requestAnimationFrame(appendBatch);
  };

  button.addEventListener("click", () => {
    expanded = !expanded;
    setExpanded(expanded);
    button.classList.toggle("expanded", expanded);
    button.setAttribute("aria-expanded", String(expanded));
    items.hidden = !expanded;
    if (expanded && nextIndex < tasks.length && frame === undefined) {
      frame = requestAnimationFrame(appendBatch);
    } else if (!expanded && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  });

  listEl.append(el("div", { class: "w-collapsible-group" }, button, items));
  if (expanded) appendBatch();
}

function groupLabel(label: string, count: number, tone: string): HTMLElement {
  return el(
    "div",
    { class: `w-group ${tone}` },
    el("span", {}, label),
    el("strong", {}, String(count)),
    el("span", { class: "w-group-rule", "aria-hidden": "true" }),
  );
}

function groupToggle(label: string, count: number, expanded: boolean, tone: string): HTMLButtonElement {
  const button = el("button", {
    class: `w-group w-group-toggle ${tone}${expanded ? " expanded" : ""}`,
    type: "button",
    "aria-expanded": String(expanded),
  });
  button.append(
    el("span", {}, label),
    el("strong", {}, String(count)),
    el("span", { class: "w-group-rule", "aria-hidden": "true" }),
    el("span", { class: "w-group-caret", "aria-hidden": "true" }),
  );
  return button;
}

function taskRow(t: Task): HTMLElement {
  const isGoal = t.kind === "goal";
  const isDeadline = t.kind === "deadline";
  const quadrant = t.quadrant || "q2";
  const row = el("div", {
    class: `w-task${t.done ? " done" : ""}${t.priority === "high" ? " pri-high" : ""}${isGoal ? " is-goal" : ""}${isDeadline ? " is-deadline" : ""}`,
  });
  const meta = el("div", { class: "w-meta" }, el("span", { class: `w-quad w-quad-${quadrant}` }, quadrant.toUpperCase()));
  if (isDeadline && t.date && t.date !== todayStr()) {
    meta.append(el("span", { class: "w-deadline" }, `${t.date.slice(5)} 截止`));
  }
  if (isGoal) {
    meta.append(el("span", { class: "w-goal" }, t.date ? `目标日 ${t.date.slice(5)}` : "长期"));
  }
  if (t.repeat && t.repeat !== "none") {
    meta.append(el("span", {}, { daily: "每天", weekly: "每周", monthly: "每月" }[t.repeat]));
  }
  const title = el("div", { class: "w-title" }, t.title);
  title.title = t.title;
  row.append(el("span", { class: `w-time${t.start ? "" : " is-empty"}` }, t.start || "—"), el("div", { class: "w-body" }, title, meta));
  row.tabIndex = 0;
  row.title = "右键打开操作菜单";
  row.setAttribute("aria-haspopup", "menu");
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    showTaskMenu(t, event.clientX, event.clientY);
  });
  row.addEventListener("keydown", (event) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    const bounds = row.getBoundingClientRect();
    showTaskMenu(t, bounds.left + 12, bounds.top + Math.min(bounds.height, 24));
  });
  return row;
}

function dismissTaskMenu(): void {
  closeActiveTaskMenu?.();
}

function showTaskMenu(task: Task, x: number, y: number): void {
  dismissTaskMenu();
  const menu = document.createElement("div");
  menu.className = "widget-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", `任务操作：${task.title}`);

  const close = () => {
    menu.remove();
    document.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("keydown", onKeyDown);
    if (closeActiveTaskMenu === close) closeActiveTaskMenu = undefined;
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!menu.contains(event.target as Node)) close();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  const action = (label: string, run: () => void | Promise<void>, danger = false) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `widget-menu-item${danger ? " danger" : ""}`;
    button.setAttribute("role", "menuitem");
    button.textContent = label;
    button.addEventListener("click", () => {
      close();
      void Promise.resolve(run()).catch(() => showWidgetToast("操作失败，请稍后重试"));
    });
    menu.append(button);
  };

  action(task.done ? "取消完成" : "标记完成", async () => {
    await runTaskAction(["task", task.done ? "undone" : "done", task.id]);
  });
  action("编辑", async () => {
    try {
      await invoke("fe_show_main", {});
      await emitTo("main", "widget-edit-task", { id: task.id });
    } catch {
      showWidgetToast("无法打开任务编辑");
    }
  });
  const divider = document.createElement("div");
  divider.className = "widget-menu-divider";
  divider.setAttribute("role", "separator");
  menu.append(divider);
  action("删除", async () => {
    if (await runTaskAction(["task", "delete", task.id])) {
      showWidgetToast("已删除任务", async () => {
        if (await runTaskAction(["undo", task.id])) showWidgetToast("已撤销删除");
      });
    }
  }, true);

  document.body.append(menu);
  const bounds = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8))}px`;
  closeActiveTaskMenu = close;
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("keydown", onKeyDown);
  requestAnimationFrame(() => menu.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }));
}

async function runTaskAction(args: string[]): Promise<boolean> {
  if (saving) {
    showWidgetToast("正在保存，请稍后重试");
    return false;
  }
  saving = true;
  let result: { ok: boolean; error?: string };
  try {
    result = await invoke<{ ok: boolean; error?: string }>("fe_call", { args });
  } catch {
    saving = false;
    showWidgetToast("操作失败，请稍后重试");
    return false;
  }
  saving = false;
  if (!result.ok) {
    showWidgetToast(result.error || "操作失败");
    return false;
  }
  await reload();
  return true;
}

function showWidgetToast(message: string, onUndo?: () => Promise<void>): void {
  document.querySelector(".widget-toast")?.remove();
  window.clearTimeout(toastTimer);
  const toast = document.createElement("div");
  toast.className = "widget-toast";
  toast.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = message;
  toast.append(text);
  if (onUndo) {
    const undo = document.createElement("button");
    undo.type = "button";
    undo.textContent = "撤销";
    undo.addEventListener("click", () => {
      undo.disabled = true;
      toast.remove();
      void onUndo();
    });
    toast.append(undo);
  }
  document.body.append(toast);
  requestAnimationFrame(() => toast.classList.add("show"));
  toastTimer = window.setTimeout(() => toast.remove(), onUndo ? 5000 : 2600);
}
