// 进度：一格一项，像刻度尺上的刻度；任务太多时退化成一条连续的进度条
import type { Data } from "./types.ts";
import { el } from "./ui-shared.ts";

const MAX_TICKS = 14;

export function buildProgress(label: string, done: number, total: number): HTMLElement {
  const safeTotal = Math.max(0, total);
  const percentage = safeTotal ? Math.round((done / safeTotal) * 100) : 0;
  const complete = safeTotal > 0 && done >= safeTotal;
  const ticks =
    safeTotal <= MAX_TICKS
      ? el(
          "div",
          { class: "ticks", "aria-hidden": "true" },
          ...Array.from({ length: safeTotal }, (_, index) => el("i", { class: index < done ? "on" : "" })),
        )
      : el("div", { class: "ticks is-dense", "aria-hidden": "true" }, el("i", { class: "on", style: `width:${percentage}%` }));

  return el(
    "div",
    {
      class: "progress",
      role: "progressbar",
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": String(percentage),
      "aria-label": `${label} ${done} / ${safeTotal}`,
      title: complete ? "全部完成" : `${label} ${percentage}%`,
    },
    el("div", { class: "progress-head" }, el("span", {}, label), el("strong", {}, `${done} / ${safeTotal}`)),
    ticks,
  );
}

export function dayProgress(data: Data, date: string): { done: number; total: number } {
  const tasks = data.tasks.filter((task) => task.date === date && task.kind !== "goal");
  return { done: tasks.filter((task) => task.done).length, total: tasks.length };
}
