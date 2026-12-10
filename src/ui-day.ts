// 今日视图：时间轴（带时间的任务）+ 侧栏（待办 / 截止 / 目标 / 打卡）
import type { Data, Task } from "./types.ts";
import { el, matchesFilter, type OpenFilter, type RenderOpts } from "./ui-shared.ts";
import { minutesOf, timeOf, todayStr } from "./dates.ts";
import { taskItem, timeLabelOf } from "./ui-task-card.ts";
import { habitLane } from "./ui-habits.ts";
import { focusCapture } from "./quick-add.ts";
import { laneSection, type StageView } from "./ui-lane.ts";

const HOUR_PX = 56;
const MIN_BLOCK = 44;
const DEFAULT_MINUTES = 45;
const COMPACT_BELOW = 64;

export interface DayQuery {
  query: string;
  filter: OpenFilter;
}

interface Placed {
  task: Task;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

function matches(task: Task, query: DayQuery): boolean {
  if (!matchesFilter(task.done, query.filter)) return false;
  const text = query.query.trim().toLocaleLowerCase();
  if (!text) return true;
  return [task.title, task.notes, task.date, ...task.tags].some((value) => value.toLocaleLowerCase().includes(text));
}

/** 把带时间的任务排到刻度上；重叠的任务并排成几列 */
function placeTasks(tasks: Task[], startHour: number): Placed[] {
  const placed: Placed[] = tasks.map((task) => {
    const start = minutesOf(task.start!);
    const end = task.end ? Math.max(minutesOf(task.end), start + 15) : start + DEFAULT_MINUTES;
    return {
      task,
      top: ((start - startHour * 60) / 60) * HOUR_PX,
      height: Math.max(MIN_BLOCK, ((end - start) / 60) * HOUR_PX),
      lane: 0,
      lanes: 1,
    };
  });

  const sorted = [...placed].sort((a, b) => a.top - b.top || b.height - a.height);
  let cluster: Placed[] = [];
  let clusterEnd = -Infinity;
  let laneEnds: number[] = [];
  const flush = () => {
    for (const item of cluster) item.lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
    clusterEnd = -Infinity;
  };
  for (const item of sorted) {
    if (item.top >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= item.top);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = item.top + item.height;
    item.lane = lane;
    clusterEnd = Math.max(clusterEnd, item.top + item.height);
    cluster.push(item);
  }
  flush();
  return placed;
}

let nowLine: { node: HTMLElement; label: HTMLElement; past: HTMLElement; startHour: number } | undefined;

/** 每隔半分钟把「现在」线挪到当前时间 */
export function tickNowLine(): void {
  if (!nowLine?.node.isConnected) return;
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const top = ((minutes - nowLine.startHour * 60) / 60) * HOUR_PX;
  nowLine.node.style.top = `${top}px`;
  nowLine.label.textContent = `现在 ${timeOf(minutes)}`;
  nowLine.past.style.height = `${Math.max(0, top)}px`;
}

function buildTimeline(data: Data, opts: RenderOpts, selectedDate: string, query: DayQuery): HTMLElement {
  const today = todayStr();
  const timed = data.tasks
    .filter((task) => task.date === selectedDate && task.kind === "normal" && task.start && matches(task, query))
    .sort((a, b) => a.start!.localeCompare(b.start!) || a.id.localeCompare(b.id));

  let startHour = 7;
  let endHour = 22;
  for (const task of timed) {
    const start = Math.floor(minutesOf(task.start!) / 60);
    const end = task.end ? Math.ceil(minutesOf(task.end) / 60) : start + 1;
    startHour = Math.min(startHour, start);
    endHour = Math.max(endHour, end);
  }
  startHour = Math.max(0, startHour);
  endHour = Math.min(24, Math.max(startHour + 1, endHour));

  const canvasHeight = (endHour - startHour) * HOUR_PX;
  const canvas = el("div", { class: "timeline-canvas", style: `height:${canvasHeight}px` });
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const isToday = selectedDate === today;

  for (let hour = startHour; hour <= endHour; hour++) {
    const past = isToday && hour * 60 <= nowMinutes;
    canvas.append(
      el(
        "div",
        { class: `hour${past ? " is-past" : ""}`, style: `top:${(hour - startHour) * HOUR_PX}px` },
        el("span", { class: "hour-label" }, String(hour).padStart(2, "0")),
      ),
    );
  }

  const placed = placeTasks(timed, startHour);
  for (const item of placed) {
    const width = `calc((100% - var(--gutter)) / ${item.lanes} - 4px)`;
    const left = `calc(var(--gutter) + (100% - var(--gutter)) * ${item.lane / item.lanes})`;
    canvas.append(
      el(
        "div",
        { class: "slot", style: `top:${item.top}px;height:${item.height}px;left:${left};width:${width}` },
        taskItem(item.task, opts, {
          variant: "block",
          compact: item.height < COMPACT_BELOW,
          timeLabel: timeLabelOf(item.task),
        }),
      ),
    );
  }

  // 「现在」线只在看今天时出现；第一次渲染时把视口停在它附近
  let anchor = placed.length ? Math.min(...placed.map((item) => item.top)) : 0;
  if (isToday) {
    const top = ((nowMinutes - startHour * 60) / 60) * HOUR_PX;
    if (top >= 0 && top <= canvasHeight) {
      const past = el("div", { class: "timeline-past", style: `height:${top}px` });
      const label = el("span", { class: "now-label" }, `现在 ${timeOf(nowMinutes)}`);
      const node = el("div", { class: "now-line", style: `top:${top}px` }, label);
      canvas.append(past, node);
      nowLine = { node, label, past, startHour };
      anchor = top;
    } else {
      nowLine = undefined;
    }
  } else {
    nowLine = undefined;
  }

  if (!timed.length) {
    canvas.append(el("p", { class: "timeline-empty" }, "今天还没有带时间的安排。点一下刻度上的某个位置，就能在那个时间添加。"));
  }

  // 点空白刻度 → 打开捕捉行并预填时间
  canvas.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest(".task")) return;
    const rect = canvas.getBoundingClientRect();
    const minutes = startHour * 60 + ((event.clientY - rect.top) / HOUR_PX) * 60;
    focusCapture(timeOf(Math.round(minutes / 15) * 15));
  });

  return el("div", { class: "timeline", "data-scroll": "timeline", "data-anchor": String(Math.round(anchor)) }, canvas);
}

export function renderDay(data: Data, opts: RenderOpts, selectedDate: string, query: DayQuery): StageView {
  const today = todayStr();
  const row = (task: Task, showDate = false) => taskItem(task, opts, { variant: "row", showDate });
  const dayTasks = data.tasks.filter((task) => task.date === selectedDate && matches(task, query));

  const overdue = data.tasks
    .filter((task) => !task.done && task.kind !== "goal" && task.date !== "" && task.date < today)
    .filter((task) => matches(task, query))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? "99:99").localeCompare(b.start ?? "99:99"));
  const untimed = dayTasks.filter((task) => task.kind === "normal" && !task.start);
  const deadlines = data.tasks
    .filter((task) => task.kind === "deadline" && task.date !== "" && (task.date === selectedDate || (!task.done && task.date >= today)))
    .filter((task) => matches(task, query))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const goals = data.tasks.filter((task) => task.kind === "goal" && !task.done).filter((task) => matches(task, query));

  const aside: HTMLElement[] = [];
  if (overdue.length && selectedDate === today) {
    aside.push(laneSection("逾期", overdue.length, overdue.map((task) => row(task, true)), { alert: true }));
  }
  aside.push(laneSection("待办", untimed.length, untimed.map((task) => row(task)), { empty: "今天没有不带时间的待办。" }));
  if (deadlines.length) aside.push(laneSection("截止", deadlines.length, deadlines.map((task) => row(task))));
  if (goals.length) aside.push(laneSection("长期目标", goals.length, goals.map((task) => row(task))));
  aside.push(habitLane(data, opts, selectedDate));

  const timedCount = dayTasks.filter((task) => task.kind === "normal" && task.start).length;
  return {
    main: buildTimeline(data, opts, selectedDate, query),
    aside,
    count: timedCount + untimed.length + deadlines.length + goals.length + (selectedDate === today ? overdue.length : 0),
  };
}
