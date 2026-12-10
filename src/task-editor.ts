// 编辑任务：所有字段都在一张弹层里，分「时间」和「归类」两组
import type { Task } from "./types.ts";
import { taskEditArgs } from "./cli-args.ts";
import { el, taskQuadrant, type RenderOpts } from "./ui-shared.ts";
import { openSheet } from "./sheet.ts";

function field(label: string, control: HTMLElement, wide = false): HTMLElement {
  const node = el("label", { class: `field${wide ? " field-wide" : ""}` }, el("span", {}, label), control);
  control.setAttribute("aria-label", label);
  return node;
}

function textInput(type: string, name: string, value: string): HTMLInputElement {
  const control = el("input", { type, name });
  control.value = value;
  return control;
}

function select(name: string, label: string, items: ReadonlyArray<readonly [string, string]>, value: string): HTMLSelectElement {
  const control = document.createElement("select");
  control.name = name;
  control.setAttribute("aria-label", label);
  for (const [key, text] of items) control.append(new Option(text, key));
  control.value = value;
  return control;
}

export function openTaskEditor(task: Task, opts: RenderOpts): void {
  const title = textInput("text", "title", task.title);
  title.required = true;
  const date = textInput("date", "date", task.date);
  const start = textInput("time", "start", task.start || "");
  const end = textInput("time", "end", task.end || "");
  const remind = textInput("time", "remind", task.remind_at || "");
  const tags = textInput("text", "tags", task.tags.join(","));
  const notes = el("textarea", { name: "notes", rows: "3", placeholder: "可选备注" });
  notes.value = task.notes;

  const kind = select("kind", "类型", [["normal", "待办"], ["deadline", "截止"], ["goal", "长期目标"]], task.kind);
  const quadrant = select(
    "quadrant",
    "四象限",
    [["q1", "Q1 · 重要且紧急"], ["q2", "Q2 · 重要不紧急"], ["q3", "Q3 · 不重要但紧急"], ["q4", "Q4 · 不重要不紧急"]],
    taskQuadrant(task),
  );
  const repeat = select("repeat", "重复", [["none", "不重复"], ["daily", "每天"], ["weekly", "每周"], ["monthly", "每月"]], task.repeat || "none");
  const priority = select("priority", "优先级", [["normal", "普通"], ["high", "高"], ["low", "低"]], task.priority);
  const project = select(
    "project",
    "项目",
    [["", "未归属项目"], ...opts.data.projects.filter((item) => !item.archived || item.id === task.project_id).map((item) => [item.id, item.name] as const)],
    task.project_id || "",
  );

  // 上级任务不能是自己，也不能是自己的后代
  const descendants = new Set<string>();
  const childrenByParent = new Map<string, Task[]>();
  for (const item of opts.data.tasks) {
    if (!item.parent_id) continue;
    const children = childrenByParent.get(item.parent_id) || [];
    children.push(item);
    childrenByParent.set(item.parent_id, children);
  }
  const pending = [task.id];
  while (pending.length) {
    const parentId = pending.pop()!;
    for (const child of childrenByParent.get(parentId) || []) {
      if (!descendants.has(child.id)) {
        descendants.add(child.id);
        pending.push(child.id);
      }
    }
  }
  const parent = select(
    "parent",
    "上级任务",
    [["", "项目根任务"], ...opts.data.tasks.filter((item) => item.id !== task.id && !descendants.has(item.id) && item.repeat === "none").map((item) => [item.id, item.title] as const)],
    task.parent_id || "",
  );

  const syncLocation = () => {
    const selectedParent = opts.data.tasks.find((item) => item.id === parent.value);
    project.disabled = Boolean(selectedParent);
    if (selectedParent) project.value = selectedParent.project_id || "";
  };
  parent.addEventListener("change", syncLocation);
  syncLocation();

  const syncKind = () => {
    date.required = kind.value !== "goal";
    repeat.disabled = kind.value === "goal";
    if (repeat.disabled) repeat.value = "none";
    remind.disabled = kind.value === "goal" && !date.value;
    if (remind.disabled) remind.value = "";
  };
  kind.addEventListener("change", syncKind);
  date.addEventListener("change", syncKind);
  start.addEventListener("change", () => {
    if (task.start && remind.value === task.start) remind.value = start.value;
    else if (!task.start && !task.remind_at && !remind.value) remind.value = start.value;
  });
  syncKind();

  const form = el(
    "form",
    { class: "sheet-form" },
    field("标题", title, true),
    el(
      "section",
      { class: "sheet-section" },
      el("h3", {}, "时间"),
      el(
        "div",
        { class: "form-grid-3" },
        field(kind.value === "deadline" ? "截止日期" : "日期", date),
        field("开始", start),
        field("结束", end),
      ),
      el("div", { class: "form-grid" }, field("重复", repeat), field("提醒时间", remind)),
    ),
    el(
      "section",
      { class: "sheet-section" },
      el("h3", {}, "归类"),
      el("div", { class: "form-grid" }, field("类型", kind), field("四象限", quadrant)),
      el("div", { class: "form-grid" }, field("项目", project), field("上级任务", parent)),
      el("div", { class: "form-grid" }, field("优先级", priority), field("标签（逗号分隔）", tags)),
    ),
    field("备注", notes, true),
  );
  form.id = "task-editor-form";

  const save = el("button", { type: "submit", class: "btn btn-primary", form: form.id }, "保存");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (start.value && end.value && end.value < start.value) {
      end.setCustomValidity("结束时间不能早于开始时间");
      end.reportValidity();
      return;
    }
    end.setCustomValidity("");
    const args = taskEditArgs(task.id, [
      ["title", task.title, title.value.trim()],
      ["kind", task.kind, kind.value],
      ["quadrant", taskQuadrant(task), quadrant.value],
      ["date", task.date, date.value],
      ["start", task.start || "", start.value],
      ["end", task.end || "", end.value],
      ["repeat", task.repeat || "none", repeat.value],
      ["remind", task.remind_at || "", remind.value],
      ["project", task.project_id || "", project.value],
      ["parent", task.parent_id || "", parent.value],
      ["priority", task.priority, priority.value],
      ["tags", task.tags.join(","), tags.value.trim()],
      ["notes", task.notes, notes.value],
    ]);
    if (args.length === 3 || (await opts.onCall(args)).ok) handle.close();
  });

  const handle = openSheet({
    title: "编辑任务",
    body: () => form,
    focus: title,
    actions: (close) => [el("span", { class: "spacer" }), el("button", { type: "button", class: "btn", onclick: close }, "取消"), save],
  });
}
