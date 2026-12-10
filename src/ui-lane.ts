// 侧栏里的小组件：分区标题 + 列表行，以及各模式共用的摘要行
import { el } from "./ui-shared.ts";

export interface StageView {
  main: HTMLElement;
  aside: HTMLElement[];
  count: number;
}

export function laneSection(
  title: string,
  count: number,
  rows: HTMLElement[],
  options: { alert?: boolean; empty?: string; link?: { label: string; onClick: () => void } } = {},
): HTMLElement {
  return el(
    "section",
    { class: "lane-section" },
    el(
      "h3",
      { class: `lane-title${options.alert ? " is-alert" : ""}` },
      title,
      el("span", { class: "lane-count" }, String(count)),
      options.link ? el("button", { class: "lane-link", type: "button", onclick: options.link.onClick }, options.link.label) : null,
    ),
    el("div", { class: "lane-list" }, ...rows),
    !rows.length && options.empty ? el("p", { class: "lane-empty" }, options.empty) : null,
  );
}

/** 侧栏里的摘要：项目 / 矩阵 / 打卡模式用 */
export function summarySection(
  title: string,
  rows: Array<{ label: string; value: string; tone?: "is-alert" | "is-good"; note?: string }>,
): HTMLElement {
  return el(
    "section",
    { class: "lane-section" },
    el("h3", { class: "lane-title" }, title),
    el(
      "div",
      { class: "lane-list" },
      ...rows.map((row) =>
        el(
          "div",
          { class: `stat-row${row.tone ? ` ${row.tone}` : ""}` },
          el("span", {}, row.label),
          row.note ? el("small", {}, row.note) : null,
          el("strong", {}, row.value),
        ),
      ),
    ),
  );
}
