// 任务行：时间轴上的「块」和列表里的「行」共用同一套结构
import type { Task } from "./types.ts";
import type { RenderOpts } from "./ui-shared.ts";
import { el, taskQuadrant } from "./ui-shared.ts";
import { taskDeleteArgs, taskEditArgs, taskToggleArgs, undoArgs } from "./cli-args.ts";
import { dueLabel, shortDate, todayStr } from "./dates.ts";
import { icon } from "./icons.ts";
import { openTaskEditor } from "./task-editor.ts";

export const QUADRANT_META = {
  q1: { label: "重要且紧急", short: "Q1" },
  q2: { label: "重要不紧急", short: "Q2" },
  q3: { label: "不重要但紧急", short: "Q3" },
  q4: { label: "不重要不紧急", short: "Q4" },
} as const;

const REPEAT_LABELS = { daily: "每天", weekly: "每周", monthly: "每月" } as const;

export interface TaskItemOptions {
  /** row = 列表行（侧栏、项目树、象限）；缺省为时间轴上的块 */
  variant?: "block" | "row";
  /** 时间轴矮块：压成一行 */
  compact?: boolean;
  /** 时间轴块上显示的时间文字 */
  timeLabel?: string;
  showDate?: boolean;
  tree?: Map<string, Task[]>;
  ancestors?: ReadonlySet<string>;
}

export function timeLabelOf(task: Task): string {
  return task.start ? `${task.start}${task.end ? `–${task.end}` : ""}` : "";
}

export function taskItem(task: Task, opts: RenderOpts, options: TaskItemOptions = {}): HTMLElement {
  const today = todayStr();
  const quadrant = taskQuadrant(task);
  const isTree = Boolean(options.tree);
  const isRow = options.variant === "row";
  const overdue = !task.done && task.date !== "" && task.date < today && task.kind !== "goal";
  const children = options.tree?.get(task.id) || [];

  const chips: HTMLElement[] = [];
  if (isRow && task.start) chips.push(el("span", { class: "chip chip-time" }, timeLabelOf(task)));
  chips.push(el("span", { class: `chip chip-q ${quadrant}`, title: QUADRANT_META[quadrant].label }, QUADRANT_META[quadrant].short));
  if (task.project_id && !isTree) {
    const project = opts.data.projects.find((item) => item.id === task.project_id);
    if (project) chips.push(el("span", { class: "chip chip-project" }, project.name));
  }
  if (task.parent_id && !isTree) {
    const parent = opts.data.tasks.find((item) => item.id === task.parent_id);
    if (parent) chips.push(el("span", { class: "chip chip-parent" }, `上级：${parent.title}`));
  }
  if (options.showDate) chips.push(el("span", { class: "chip chip-date" }, task.date ? shortDate(task.date) : "无日期"));
  if (task.remind_at) chips.push(el("span", { class: "chip chip-remind" }, `提醒 ${task.remind_at}`));
  if (task.repeat && task.repeat !== "none") chips.push(el("span", { class: "chip chip-repeat" }, REPEAT_LABELS[task.repeat]));
  if (overdue) chips.push(el("span", { class: "chip chip-due" }, "已逾期"));
  if (task.kind === "deadline" && task.date) {
    const due = dueLabel(task.date, today);
    chips.push(el("span", { class: `chip ${due.urgent ? "chip-due" : "chip-soon"}` }, due.text));
  }
  if (task.kind === "goal") {
    chips.push(el("span", { class: "chip chip-goal" }, task.date ? `目标日 ${shortDate(task.date)}` : "长期"));
  }
  if (isTree && children.length) {
    const doneChildren = children.filter((child) => child.done).length;
    chips.push(el("span", { class: "chip chip-sub" }, `子任务 ${doneChildren}/${children.length}`));
  }
  for (const tag of task.tags) chips.push(el("span", { class: "chip chip-tag" }, tag));

  const titleEl = el("span", { class: "task-title", title: "双击编辑" }, task.title);
  titleEl.addEventListener("dblclick", () => beginInlineEdit(titleEl, task, opts));

  const check = el(
    "button",
    {
      class: "task-check",
      type: "button",
      title: task.done ? "标记未完成" : "完成",
      "aria-label": task.done ? `把「${task.title}」标为未完成` : `完成「${task.title}」`,
      "aria-pressed": String(task.done),
      "data-focus-key": `check-${task.id}`,
      onclick: async () => {
        await opts.onCall(taskToggleArgs(task.id));
      },
    },
    task.done ? icon("check", 12) : null,
  );

  const actions = el(
    "div",
    { class: "task-actions" },
    el(
      "button",
      {
        class: "task-act",
        type: "button",
        title: "编辑",
        "aria-label": `编辑「${task.title}」`,
        "data-focus-key": `edit-${task.id}`,
        onclick: () => openTaskEditor(task, opts),
      },
      icon("edit", 15),
    ),
    el(
      "button",
      {
        class: "task-act is-danger",
        type: "button",
        title: "删除",
        "aria-label": `删除「${task.title}」`,
        "data-focus-key": `del-${task.id}`,
        onclick: async () => {
          const result = await opts.onCall(taskDeleteArgs(task.id));
          if (result.ok) {
            window.__dailyflow.undoToast("已删除任务", async () => {
              await opts.onCall(undoArgs(task.id));
            });
          }
        },
      },
      icon("trash", 15),
    ),
  );

  const item = el(
    "article",
    {
      class: `task pri-${task.priority}${isRow ? " is-row" : " is-block"}${options.compact ? " is-compact" : ""}${task.done ? " is-done" : ""}${task.kind === "goal" ? " is-goal" : ""}${task.kind === "deadline" ? " is-deadline" : ""}`,
      "data-task-id": task.id,
    },
    check,
    el(
      "div",
      { class: "task-main" },
      el("div", { class: "task-head" }, options.timeLabel ? el("span", { class: "task-time" }, options.timeLabel) : null, titleEl),
      el("div", { class: "task-meta" }, ...chips),
      task.notes ? el("p", { class: "task-notes" }, task.notes) : null,
    ),
    actions,
  );

  if (!isTree) return item;

  // —— 任务树：子任务表单 + 递归子节点 ——
  const project = task.project_id ? opts.data.projects.find((entry) => entry.id === task.project_id) : undefined;
  const ancestors = options.ancestors ?? new Set<string>();
  if (ancestors.has(task.id)) return item;

  let childForm: HTMLFormElement | undefined;
  if (task.repeat === "none" && !project?.archived) {
    const childTitle = el("input", { type: "text", placeholder: "子任务名称", "aria-label": `为「${task.title}」添加子任务` });
    childForm = el(
      "form",
      { class: "task-child-form", hidden: "" },
      childTitle,
      el("button", { type: "submit", class: "btn btn-sm btn-primary" }, "添加"),
      el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "取消"),
    );
    childForm.querySelector<HTMLButtonElement>(".btn-ghost")!.addEventListener("click", () => {
      childForm!.hidden = true;
      childTitle.value = "";
    });
    childForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = childTitle.value.trim();
      if (!title) {
        childTitle.focus();
        return;
      }
      const args = ["task", "add", title, "--parent", task.id];
      if (task.date) args.push("--date", task.date);
      const result = await opts.onCall(args);
      if (result.ok) {
        childTitle.value = "";
        childForm!.hidden = true;
      }
    });
    actions.prepend(
      el(
        "button",
        {
          class: "task-act",
          type: "button",
          title: "添加子任务",
          "aria-label": `为「${task.title}」添加子任务`,
          onclick: () => {
            childForm!.hidden = !childForm!.hidden;
            if (!childForm!.hidden) childTitle.focus();
          },
        },
        icon("plus", 15),
      ),
    );
  }

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(task.id);
  const node = el("div", { class: `task-tree-node${children.length ? " has-children" : ""}` }, item);
  if (childForm) node.append(childForm);
  for (const child of children) {
    node.append(taskItem(child, opts, { variant: "row", showDate: true, tree: options.tree, ancestors: nextAncestors }));
  }
  return node;
}

/** 双击行内编辑：标题输入框替换标题文本，Enter 保存 / Esc 取消 */
function beginInlineEdit(titleEl: HTMLElement, task: Task, opts: RenderOpts): void {
  if (titleEl.parentElement?.querySelector(".task-inline-input")) return;
  const old = task.title;
  const input = el("input", { class: "task-inline-input", type: "text", "aria-label": "任务标题" });
  input.value = old;
  titleEl.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let finished = false;
  const finish = async (save: boolean) => {
    if (finished) return;
    finished = true;
    const value = input.value.trim();
    if (save && value && value !== old) {
      await opts.onCall(taskEditArgs(task.id, [["title", old, value]]));
    }
    window.__dailyflow.rerender();
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.isComposing || event.keyCode === 229)) return;
    if (event.key === "Enter") void finish(true);
    else if (event.key === "Escape") void finish(false);
    event.stopPropagation();
  });
  input.addEventListener("blur", () => void finish(true));
}
