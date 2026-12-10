// 重要性矩阵：横轴紧急、纵轴重要，十字线就是坐标轴本身
import type { Data, Quadrant, Task } from "./types.ts";
import { el, matchesFilter, taskQuadrant, type OpenFilter, type RenderOpts } from "./ui-shared.ts";
import { QUADRANT_META, taskItem } from "./ui-task-card.ts";
import { summarySection, type StageView } from "./ui-lane.ts";

const HINTS: Record<Quadrant, string> = {
  q1: "先处理，避免继续积压",
  q2: "留出时间，安排进计划",
  q3: "尽量委派或快速处理",
  q4: "减少、合并或稍后再做",
};

function byDate(left: Task, right: Task): number {
  return (left.date || "9999").localeCompare(right.date || "9999")
    || (left.start || "99:99").localeCompare(right.start || "99:99")
    || left.id.localeCompare(right.id);
}

export function renderMatrixBoard(data: Data, opts: RenderOpts, query: { query: string; filter: OpenFilter }): StageView {
  const text = query.query.trim().toLocaleLowerCase();
  const matches = data.tasks
    .filter((task) => matchesFilter(task.done, query.filter))
    .filter((task) => !text || [task.title, task.notes, task.date, ...task.tags].some((value) => value.toLocaleLowerCase().includes(text)))
    .sort(byDate);

  const board = el(
    "div",
    { class: "matrix" },
    el("div", { class: "matrix-axis matrix-y", "aria-hidden": "true" }, el("span", {}, "重要"), el("span", {}, "不重要")),
  );

  const counts: Record<Quadrant, number> = { q1: 0, q2: 0, q3: 0, q4: 0 };
  for (const quadrant of ["q1", "q2", "q3", "q4"] as const) {
    const items = matches.filter((task) => taskQuadrant(task) === quadrant);
    counts[quadrant] = items.length;
    board.append(
      el(
        "section",
        { class: `matrix-cell ${quadrant}`, "data-scroll": `matrix-${quadrant}`, "aria-label": `${QUADRANT_META[quadrant].short} ${QUADRANT_META[quadrant].label}` },
        el(
          "header",
          { class: "matrix-head" },
          el("span", { class: "matrix-code" }, QUADRANT_META[quadrant].short),
          el("strong", {}, QUADRANT_META[quadrant].label),
          el("span", { class: "matrix-count" }, String(items.length)),
        ),
        el("p", { class: "matrix-hint" }, HINTS[quadrant]),
        el(
          "div",
          { class: "matrix-items" },
          ...(items.length
            ? items.map((task) => taskItem(task, opts, { variant: "row", showDate: true }))
            : [el("p", { class: "project-empty" }, "暂无任务")]),
        ),
      ),
    );
  }
  board.append(el("div", { class: "matrix-axis matrix-x", "aria-hidden": "true" }, el("span", {}, "不紧急"), el("span", {}, "紧急")));

  const aside = [
    summarySection("象限分布", [
      { label: "Q1 重要且紧急", value: String(counts.q1), tone: counts.q1 ? "is-alert" : undefined },
      { label: "Q2 重要不紧急", value: String(counts.q2) },
      { label: "Q3 不重要但紧急", value: String(counts.q3) },
      { label: "Q4 不重要不紧急", value: String(counts.q4) },
    ]),
  ];
  return { main: board, aside, count: matches.length };
}
