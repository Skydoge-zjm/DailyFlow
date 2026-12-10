// 周条：横向的日期轴，每格下面是当天的任务负荷
import type { Data } from "./types.ts";
import type { RenderOpts } from "./ui-shared.ts";
import { el } from "./ui-shared.ts";
import { WEEKDAYS, addDays, parseDate, todayStr, weekStart } from "./dates.ts";
import { icon } from "./icons.ts";

export function weekStrip(data: Data, selected: string, opts: RenderOpts): HTMLElement {
  const today = todayStr();
  const monday = weekStart(selected);
  const grid = el("div", { class: "week-grid" });

  for (let index = 0; index < 7; index++) {
    const date = addDays(monday, index);
    const day = parseDate(date);
    const dayTasks = data.tasks.filter((task) => task.date === date && task.kind !== "goal");
    const open = dayTasks.filter((task) => !task.done).length;
    const done = dayTasks.length - open;
    grid.append(
      el(
        "button",
        {
          class: `week-day${date === selected ? " is-selected" : ""}${date === today ? " is-today" : ""}`,
          type: "button",
          "aria-pressed": String(date === selected),
          "aria-label": `${date}，${dayTasks.length} 项任务${date === today ? "，今天" : ""}`,
          onclick: () => opts.onSelectDate(date),
        },
        el("span", { class: "wd" }, WEEKDAYS[day.getDay()].slice(1)),
        el("span", { class: "dn" }, String(day.getDate())),
        el(
          "span",
          { class: "load", "aria-hidden": "true" },
          ...Array.from({ length: Math.min(open, 4) }, () => el("i")),
          ...Array.from({ length: Math.min(done, 2) }, () => el("i", { class: "done" })),
        ),
      ),
    );
  }

  const shift = (days: number) => opts.onSelectDate(addDays(selected, days));
  return el(
    "div",
    { class: "week" },
    el("button", { class: "week-nav", type: "button", "aria-label": "上一周", title: "上一周", onclick: () => shift(-7) }, icon("prev", 16)),
    grid,
    el("button", { class: "week-nav", type: "button", "aria-label": "下一周", title: "下一周", onclick: () => shift(7) }, icon("next", 16)),
  );
}
