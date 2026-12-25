// 捕捉行：一行写下要做的事，回车即添加；「详细」展开后才出现其余字段
import { taskAddArgs } from "./cli-args.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { icon } from "./icons.ts";
import { monthDay, resolveDateToken, todayStr } from "./dates.ts";
import { normalizeTime, parseQuickAdd } from "./quick-parse.ts";

interface CaptureState {
  title: string;
  date: string;
  time: string;
  kind: string;
  quadrant: string;
  project: string;
  priority: string;
  repeat: string;
  remindMode: string;
  remindTime: string;
  detailsOpen: boolean;
}

const state: CaptureState = {
  title: "",
  date: "",
  time: "",
  kind: "normal",
  quadrant: "q2",
  project: "",
  priority: "",
  repeat: "none",
  remindMode: "start",
  remindTime: "",
  detailsOpen: false,
};

let lastSelectedDate = "";
let draftRevision = 0;
let mounted: {
  input: HTMLInputElement;
  time: HTMLInputElement;
  details: HTMLElement;
  more: HTMLButtonElement;
} | undefined;

function select(name: string, label: string, items: ReadonlyArray<readonly [string, string]>, value: string): HTMLSelectElement {
  const control = document.createElement("select");
  control.name = name;
  control.setAttribute("aria-label", label);
  for (const [key, text] of items) control.append(new Option(text, key));
  control.value = value;
  return control;
}

function field(label: string, control: HTMLElement, wide = false): HTMLElement {
  const node = el("label", { class: `field${wide ? " field-wide" : ""}` }, el("span", {}, label), control);
  control.setAttribute("aria-label", label);
  return node;
}

/** 时间轴上点了某个刻度：展开详细面板、预填时间并聚焦标题 */
export function focusCapture(time?: string): void {
  if (!mounted) return;
  if (time) {
    draftRevision += 1;
    state.time = time;
    state.detailsOpen = true;
    mounted.details.hidden = false;
    mounted.time.value = time;
    mounted.more.setAttribute("aria-expanded", "true");
    mounted.more.textContent = "收起";
  }
  mounted.input.focus();
}

export function captureForm(opts: RenderOpts, selectedDate: string, projectMode: boolean): HTMLElement {
  const today = todayStr();
  if (lastSelectedDate !== selectedDate) {
    state.date = "";
    lastSelectedDate = selectedDate;
  }

  const input = el("input", {
    class: "capture-input",
    type: "text",
    name: "title",
    placeholder: "写下要做的事，试试「明天 9:30 开会」",
    "aria-label": "任务标题",
    "data-focus-key": "capture-title",
    autocomplete: "off",
  });
  input.value = state.title;

  const parseLine = el("p", { class: "capture-parse", hidden: "", "aria-live": "polite" });

  const date = el("input", { type: "date", name: "date", "data-focus-key": "capture-date" });
  date.value = state.date || selectedDate;
  const time = el("input", { type: "time", name: "time", "data-focus-key": "capture-time" });
  time.value = state.time;
  const kind = select("kind", "类型", [["normal", "待办"], ["deadline", "截止"], ["goal", "长期目标"]], state.kind);
  const quadrant = select(
    "quadrant",
    "四象限",
    [["q1", "Q1 重要且紧急"], ["q2", "Q2 重要不紧急"], ["q3", "Q3 不重要但紧急"], ["q4", "Q4 不重要不紧急"]],
    state.quadrant,
  );
  const priority = select("priority", "优先级", [["", "普通"], ["high", "高"], ["low", "低"]], state.priority);
  const repeat = select("repeat", "重复", [["none", "不重复"], ["daily", "每天"], ["weekly", "每周"], ["monthly", "每月"]], state.repeat);
  const remindMode = select("reminder-mode", "提醒", [["start", "随日程时间"], ["off", "不提醒"], ["custom", "指定时间"]], state.remindMode);
  const remindTime = el("input", { type: "time", name: "reminder-time", "data-focus-key": "capture-remind-time" });
  remindTime.value = state.remindTime;
  const project = select(
    "project",
    "所属项目",
    [["", "未归属项目"], ...opts.data.projects.filter((item) => !item.archived).map((item) => [item.id, item.name] as const)],
    state.project,
  );

  const dateField = field("日期", date);
  const dateLabel = dateField.querySelector("span")!;
  const timeField = field("时间", time);
  const remindTimeField = field("提醒时间", remindTime);

  const syncKind = () => {
    const goal = kind.value === "goal";
    repeat.disabled = goal;
    remindMode.disabled = goal;
    if (goal) {
      repeat.value = "none";
      remindMode.value = "off";
    }
    timeField.hidden = goal;
    dateLabel.textContent = goal ? "目标日期" : kind.value === "deadline" ? "截止日期" : "日期";
    remindTimeField.hidden = remindMode.disabled || remindMode.value !== "custom";
    remindTime.required = !remindTimeField.hidden;
  };

  const refreshParse = () => {
    state.title = input.value;
    const parsed = parseQuickAdd(input.value);
    const parts: string[] = [];
    if (parsed.date) {
      const resolved = resolveDateToken(parsed.date, today);
      if (resolved) {
        date.value = resolved;
        parts.push(monthDay(resolved));
      }
    } else {
      date.value = state.date || selectedDate;
    }
    if (parsed.start) {
      const normalized = normalizeTime(parsed.start);
      if (normalized) {
        time.value = normalized;
        parts.push(normalized);
      }
    }
    const recognized = parts.length > 0 && Boolean(parsed.title);
    parseLine.hidden = !recognized;
    if (recognized) parseLine.replaceChildren("识别为 ", el("b", {}, parts.join(" ")), ` · ${parsed.title}`);
  };

  const syncState = () => {
    state.date = date.value === selectedDate ? "" : date.value;
    state.time = time.value;
    state.kind = kind.value;
    state.quadrant = quadrant.value;
    state.project = project.value;
    state.priority = priority.value;
    state.repeat = repeat.value;
    state.remindMode = remindMode.value;
    state.remindTime = remindTime.value;
  };

  input.addEventListener("input", () => {
    draftRevision += 1;
    refreshParse();
  });
  for (const control of [date, time, kind, quadrant, project, priority, repeat, remindMode, remindTime]) {
    control.addEventListener("change", () => {
      draftRevision += 1;
      syncState();
      syncKind();
    });
  }

  const more = el(
    "button",
    { class: "btn btn-ghost btn-sm capture-more", type: "button", "aria-expanded": String(state.detailsOpen) },
    state.detailsOpen ? "收起" : "详细",
  );
  const details = el(
    "div",
    { class: "capture-details" },
    dateField,
    timeField,
    field("类型", kind),
    field("重要性", quadrant),
    field("优先级", priority),
    field("重复", repeat),
    field("提醒", remindMode),
    remindTimeField,
    projectMode ? field("项目", project) : null,
    el("p", { class: "form-hint" }, "不填时间就留在侧栏的「待办」里。填了时间会挂到时间轴上；截止任务会进入追踪，长期目标会常驻列表。"),
  );
  details.hidden = !state.detailsOpen;
  more.addEventListener("click", () => {
    state.detailsOpen = !state.detailsOpen;
    details.hidden = !state.detailsOpen;
    more.setAttribute("aria-expanded", String(state.detailsOpen));
    more.textContent = state.detailsOpen ? "收起" : "详细";
  });

  const form = el(
    "form",
    { class: "capture", "aria-label": "快速添加" },
    el(
      "div",
      { class: "capture-line" },
      el("span", { class: "capture-glyph" }, icon("plus", 18)),
      input,
      more,
      el("button", { class: "btn btn-primary btn-sm", type: "submit" }, "添加"),
    ),
    parseLine,
    details,
  );

  syncKind();
  refreshParse();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const parsed = parseQuickAdd(input.value);
    const title = parsed.title.trim();
    if (!title) {
      input.focus();
      return;
    }
    const goal = kind.value === "goal";
    const dateValue = parsed.date ? resolveDateToken(parsed.date, today) ?? date.value : date.value;
    const timeValue = parsed.start ? normalizeTime(parsed.start) ?? time.value : time.value;
    const submittedRevision = draftRevision;
    const result = await opts.onCall(
      taskAddArgs(title, {
        kind: kind.value,
        project: projectMode ? project.value || undefined : undefined,
        date: dateValue || undefined,
        start: goal ? undefined : timeValue || undefined,
        priority: priority.value || undefined,
        quadrant: quadrant.value,
        repeat: !goal && repeat.value !== "none" ? repeat.value : undefined,
        remind: goal ? undefined : remindMode.value === "off" ? "off" : remindMode.value === "custom" ? remindTime.value : undefined,
      }),
    );
    if (!result.ok || draftRevision !== submittedRevision) return;
    Object.assign(state, {
      title: "",
      date: "",
      time: "",
      kind: "normal",
      quadrant: "q2",
      project: projectMode ? project.value : "",
      priority: "",
      repeat: "none",
      remindMode: "start",
      remindTime: "",
    });
    input.value = "";
    time.value = "";
    remindTime.value = "";
    kind.value = "normal";
    repeat.value = "none";
    remindMode.value = "start";
    priority.value = "";
    quadrant.value = "q2";
    syncKind();
    refreshParse();
    // A data update may have replaced this form while the request was pending.
    if (!form.isConnected) window.__dailyflow.rerender();
  });

  mounted = { input, time, details, more };
  return form;
}
