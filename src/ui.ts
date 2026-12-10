// 主窗口骨架：导航栏 / 报头 / 捕捉行 / 舞台（主区 + 侧栏）/ 状态栏
import { el, type OpenFilter, type RenderOpts } from "./ui-shared.ts";
import { icon, type IconName } from "./icons.ts";
import { monthDay, parseDate, relativeDay, todayStr, weekdayOf } from "./dates.ts";
import { taskClearDoneArgs, undoArgs } from "./cli-args.ts";
import { captureForm } from "./quick-add.ts";
import { notesPanel } from "./notes-panel.ts";
import { openThemePanel } from "./theme-panel.ts";
import { openCliPathPanel } from "./cli-path-panel.ts";
import { renderProjectsBoard } from "./ui-projects.ts";
import { renderMatrixBoard } from "./ui-matrix.ts";
import { buildProgress, dayProgress } from "./ui-metrics.ts";
import { weekStrip } from "./ui-calendar.ts";
import { openExportPanel } from "./export-panel.ts";
import { checkinDaySummary, renderCheckin } from "./ui-habits.ts";
import { renderDay, tickNowLine } from "./ui-day.ts";
import type { StageView } from "./ui-lane.ts";
import { buildTitlebar } from "./titlebar.ts";

export { el } from "./ui-shared.ts";
export type { RenderOpts } from "./ui-shared.ts";

export type WorkspaceMode = "day" | "projects" | "matrix" | "habits";

const MODES: Array<{ value: WorkspaceMode; label: string; icon: IconName; title: string; hint: string }> = [
  { value: "day", label: "今天", icon: "today", title: "今日安排", hint: "按时间安排执行" },
  { value: "projects", label: "项目", icon: "projects", title: "项目目录", hint: "按项目推进结果" },
  { value: "matrix", label: "矩阵", icon: "matrix", title: "重要性矩阵", hint: "按四象限判断优先级" },
  { value: "habits", label: "打卡", icon: "checkin", title: "打卡", hint: "按周期记录持续习惯" },
];

let taskView: WorkspaceMode = "day";
let taskSearch = "";
let taskFilter: OpenFilter = "all";
let showArchivedProjects = false;
let lastViewKey = "";

window.setInterval(tickNowLine, 30000);

export function setWorkspace(mode: WorkspaceMode): void {
  if (taskView === mode) return;
  taskView = mode;
  taskSearch = "";
  window.__dailyflow?.rerender();
}

export function handleWorkspaceShortcut(index: number): void {
  const mode = MODES[index - 1];
  if (mode) setWorkspace(mode.value);
}

interface FocusSnapshot {
  key: string;
  selection?: [number, number];
}

function captureFocus(root: HTMLElement): FocusSnapshot | undefined {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active) || !active.dataset.focusKey) return undefined;
  const selection =
    active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === "text")
      ? ([active.selectionStart, active.selectionEnd] as const)
      : undefined;
  return {
    key: active.dataset.focusKey,
    ...(selection && selection[0] !== null && selection[1] !== null ? { selection: [selection[0], selection[1]] } : {}),
  };
}

function restoreFocus(root: HTMLElement, snapshot: FocusSnapshot | undefined): void {
  if (!snapshot) return;
  const next = root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(snapshot.key)}"]`);
  next?.focus({ preventScroll: true });
  if (next instanceof HTMLInputElement && snapshot.selection) next.setSelectionRange(...snapshot.selection);
}

function captureScroll(root: HTMLElement): Map<string, number> {
  const positions = new Map<string, number>();
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    if (node.scrollTop) positions.set(node.dataset.scroll!, node.scrollTop);
  });
  return positions;
}

/** 同一个视图内重绘时保留滚动位置；换了日期或工作区就回到「现在」线附近 */
function restoreScroll(root: HTMLElement, positions: Map<string, number>, sameView: boolean): void {
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    const key = node.dataset.scroll!;
    if (sameView && positions.has(key)) {
      node.scrollTop = positions.get(key)!;
    } else if (node.dataset.anchor) {
      node.scrollTop = Math.max(0, Number(node.dataset.anchor) - node.clientHeight * 0.3);
    } else {
      node.scrollTop = 0;
    }
  });
}

export function renderApp(root: HTMLElement, opts: RenderOpts): void {
  const scroll = captureScroll(root);
  const focus = captureFocus(root);
  const { data, selectedDate } = opts;
  const today = todayStr();
  const isToday = selectedDate === today;
  const viewKey = `${taskView}|${selectedDate}`;
  const sameView = viewKey === lastViewKey;
  lastViewKey = viewKey;
  const mode = MODES.find((entry) => entry.value === taskView)!;

  // ===== 报头：日期 / 进度 / 周条 =====
  const selected = parseDate(selectedDate);
  const day = dayProgress(data, selectedDate);
  const habitSummary = checkinDaySummary(data, selectedDate);
  const masthead = el(
    "header",
    { class: "masthead" },
    el(
      "div",
      { class: "masthead-date" },
      el(
        "h1",
        { class: "date-display", "aria-label": monthDay(selectedDate) },
        String(selected.getMonth() + 1),
        el("span", {}, "月"),
        String(selected.getDate()),
        el("span", {}, "日"),
      ),
      el(
        "div",
        { class: "date-meta" },
        el("span", {}, weekdayOf(selectedDate)),
        el("span", { class: `date-relative${isToday ? " is-today" : ""}` }, relativeDay(selectedDate, today)),
        isToday
          ? null
          : el("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => opts.onSelectDate(today) }, "回到今天"),
      ),
    ),
    taskView === "habits"
      ? buildProgress("今日打卡", habitSummary.complete, habitSummary.planned)
      : buildProgress("今日完成", day.done, day.total),
    weekStrip(data, selectedDate, opts),
  );

  // ===== 导航栏 =====
  const nav = el("div", { class: "rail-nav", role: "tablist", "aria-label": "工作区" });
  MODES.forEach((entry, index) => {
    nav.append(
      el(
        "button",
        {
          class: `rail-item${taskView === entry.value ? " is-active" : ""}`,
          type: "button",
          role: "tab",
          "aria-selected": String(taskView === entry.value),
          title: `${entry.title}（Ctrl+${index + 1}）`,
          onclick: () => setWorkspace(entry.value),
        },
        icon(entry.icon, 20),
        el("span", {}, entry.label),
      ),
    );
  });
  const dark = data.settings.theme === "dark";
  const rail = el(
    "nav",
    { class: "rail", "aria-label": "主导航" },
    nav,
    el(
      "div",
      { class: "rail-tools" },
      el(
        "button",
        { class: "rail-tool", type: "button", title: "新建便签（Ctrl+Shift+N）", "aria-label": "新建便签", onclick: () => opts.onNewNote() },
        icon("note", 18),
      ),
      el(
        "button",
        { class: "rail-tool", type: "button", title: "导出工作区", "aria-label": "导出工作区", onclick: () => openExportPanel(data) },
        icon("export", 18),
      ),
      el(
        "button",
        {
          class: "rail-tool",
          type: "button",
          title: dark ? "切换到浅色" : "切换到深色",
          "aria-label": "切换明暗主题",
          onclick: () => void opts.onSettings({ theme: dark ? "light" : "dark" }),
        },
        icon(dark ? "sun" : "moon", 18),
      ),
      el(
        "button",
        { class: "rail-tool", type: "button", title: "主题与外观", "aria-label": "主题与外观", onclick: () => openThemePanel(opts) },
        icon("palette", 18),
      ),
      el("button", { class: "rail-tool", type: "button", title: "设置", "aria-label": "设置", onclick: openCliPathPanel }, icon("settings", 18)),
    ),
  );

  // ===== 舞台 =====
  const count = el("span", { class: "stage-count" });
  const searchInput = el("input", {
    class: "task-search",
    name: "search",
    type: "search",
    placeholder: taskView === "habits" ? "搜索习惯" : "搜索任务",
    "aria-label": taskView === "habits" ? "搜索习惯" : "搜索任务或项目",
    "data-focus-key": "task-search",
  });
  searchInput.value = taskSearch;
  const filterSelect = document.createElement("select");
  filterSelect.name = "task-filter";
  filterSelect.setAttribute("aria-label", "任务状态筛选");
  for (const [value, label] of [["all", "全部"], ["open", "未完成"], ["done", "已完成"]] as const) {
    filterSelect.append(new Option(label, value));
  }
  filterSelect.value = taskFilter;

  const clearDone = el(
    "button",
    {
      class: "btn btn-sm btn-ghost",
      type: "button",
      onclick: async () => {
        const result = await opts.onCall(taskClearDoneArgs(selectedDate));
        if (!result.ok) return;
        const payload = result.data as { removed?: number; deleted_ids?: string[]; retained_with_children?: number } | undefined;
        const removed = Number(payload?.removed || 0);
        const retained = Number(payload?.retained_with_children || 0);
        const deletedIds = payload?.deleted_ids || [];
        if (removed > 0) {
          const suffix = retained ? `，保留 ${retained} 项含子任务的父任务` : "";
          window.__dailyflow.undoToast(`已清理 ${removed} 项${suffix}`, async () => {
            await opts.onCall(undoArgs(...deletedIds));
          });
        } else if (retained > 0) {
          window.__dailyflow.toast(`保留 ${retained} 项仍含子任务的父任务`);
        }
      },
    },
    "清理已完成",
  );

  const body = el("div", { class: "stage-body" });
  const lane = el("aside", { class: "lane", "data-scroll": "lane", "aria-label": "侧栏" });

  const buildView = (): StageView => {
    if (taskView === "projects") {
      return renderProjectsBoard(data, opts, taskSearch, taskFilter, showArchivedProjects, () => {
        showArchivedProjects = !showArchivedProjects;
        window.__dailyflow.rerender();
      });
    }
    if (taskView === "matrix") return renderMatrixBoard(data, opts, { query: taskSearch, filter: taskFilter });
    if (taskView === "habits") return renderCheckin(data, opts, selectedDate, taskSearch);
    return renderDay(data, opts, selectedDate, { query: taskSearch, filter: taskFilter });
  };

  const refresh = () => {
    const view = buildView();
    body.replaceChildren(view.main);
    lane.replaceChildren(...view.aside, notesPanel(data, opts));
    count.textContent = String(view.count);
    clearDone.hidden = !(taskView === "day" && day.done > 0);
  };

  searchInput.addEventListener("input", () => {
    taskSearch = searchInput.value;
    refresh();
  });
  filterSelect.addEventListener("change", () => {
    taskFilter = filterSelect.value as OpenFilter;
    refresh();
  });
  refresh();

  const stage = el(
    "main",
    { class: "stage" },
    el(
      "section",
      { class: "stage-main" },
      el(
        "div",
        { class: "stage-bar" },
        el("h2", { class: "stage-title" }, mode.title),
        count,
        clearDone,
        el(
          "div",
          { class: "stage-tools" },
          el("label", { class: "search" }, icon("search", 15), searchInput),
          taskView === "habits" ? null : filterSelect,
        ),
      ),
      body,
    ),
    lane,
  );

  // ===== 状态栏 =====
  const retrying = opts.syncStatus.state === "retrying";
  const statusbar = el(
    "footer",
    { class: "statusbar" },
    el("span", { class: `status-indicator${retrying ? " retrying" : ""}`, "aria-hidden": "true" }),
    el(
      "span",
      { class: `status-label${retrying ? " retrying" : ""}`, role: "status", title: opts.syncStatus.message || "" },
      retrying ? `同步失败，正在重试（第 ${opts.syncStatus.attempt} 次）` : "已同步",
    ),
    el("span", { class: "mono" }, "%APPDATA%\\com.dailyflow.app\\data.json"),
    el("div", { class: "spacer" }),
    el("span", {}, `共 ${data.tasks.length} 项 · 习惯 ${data.habits.length} 个 · 便签 ${data.notes.length} 张`),
  );

  root.replaceChildren(
    buildTitlebar(),
    el("div", { class: "app" }, rail, el("div", { class: "workspace" }, masthead, captureForm(opts, selectedDate, taskView === "projects"), stage, statusbar)),
  );
  restoreFocus(root, focus);
  restoreScroll(root, scroll, sameView);
}
