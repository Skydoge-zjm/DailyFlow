// 打卡：习惯按周期记录，完成情况用「打卡章」和 14 天打卡条呈现
import type { Data, Habit, HabitMetricKind, HabitRecord, HabitRule, HabitSchedule } from "./types.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { fmtDate, monthLabel, todayStr } from "./dates.ts";
import { icon } from "./icons.ts";
import { openSheet } from "./sheet.ts";
import { confirmDanger } from "./confirm-dialog.ts";
import { renderSleep, sleepDaySummary } from "./ui-sleep.ts";
import { summarySection, type StageView } from "./ui-lane.ts";

let showArchived = false;
let historyHabitId = "";
let checkinView: "habits" | "sleep" = "habits";

const STRIP_DAYS = 14;
const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];

function localDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

function ruleAt(habit: Habit, date: string): HabitRule | undefined {
  return habit.rules.slice().reverse().find((rule) => rule.effective_from <= date);
}

function plannedOn(habit: Habit, date: string): boolean {
  const rule = ruleAt(habit, date);
  if (!rule || !rule.active || date < rule.start_date) return false;
  const day = localDate(date);
  if (rule.schedule.kind === "daily") return true;
  if (rule.schedule.kind === "every_n_days") {
    const diff = Math.round((day.getTime() - localDate(rule.start_date).getTime()) / 86400000);
    return diff >= 0 && diff % rule.schedule.interval === 0;
  }
  if (rule.schedule.kind === "weekdays") return rule.schedule.days.includes(day.getDay() || 7);
  return day.getDate() === rule.schedule.day;
}

function recordFor(data: Data, habit: Habit, date: string): HabitRecord | undefined {
  return data.habit_records.find((record) => record.habit_id === habit.id && record.scheduled_date === date);
}

function status(habit: Habit, record: HabitRecord | undefined): "complete" | "partial" | "missed" {
  if (!record || record.value <= 0) return "missed";
  const target = ruleAt(habit, record.scheduled_date)?.metric.target || record.metric.target;
  return record.value >= target ? "complete" : "partial";
}

function amount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
}

function metricText(kind: HabitMetricKind, value: number, unit: string): string {
  if (kind === "event") return "完成一次";
  return `${amount(value)} ${unit || (kind === "duration" ? "分钟" : "次")}`;
}

function eventRecordText(record: HabitRecord | undefined): string {
  if (!record?.recorded_at) return "";
  const time = record.recorded_at.slice(11, 16);
  const note = record.entries[record.entries.length - 1]?.note?.trim();
  return `已打卡 ${time || "刚刚"}${note ? ` · ${note}` : ""}`;
}

function scheduleText(schedule: HabitSchedule): string {
  if (schedule.kind === "daily") return "每天";
  if (schedule.kind === "every_n_days") return `每 ${schedule.interval} 天`;
  if (schedule.kind === "monthly") return `每月 ${schedule.day} 日`;
  return `每周 ${schedule.days.map((day) => WEEKDAY_LABELS[day - 1]).join("、")}`;
}

function allDates(from: string, to: string): string[] {
  const result: string[] = [];
  for (let cursor = localDate(from); cursor <= localDate(to); cursor.setDate(cursor.getDate() + 1)) {
    result.push(fmtDate(cursor));
  }
  return result;
}

function statFor(data: Data, habit: Habit, today: string) {
  const start = habit.rules[0]?.start_date || today;
  const dates = allDates(start, today).filter((date) => plannedOn(habit, date));
  let complete = 0;
  let partial = 0;
  let normalRun = 0;
  let normalBest = 0;
  let inclusiveRun = 0;
  let inclusiveBest = 0;
  for (const date of dates) {
    const record = recordFor(data, habit, date);
    const state = status(habit, record);
    if (state === "complete") {
      complete += 1;
      inclusiveRun += 1;
      normalRun = record?.is_backfill ? 0 : normalRun + 1;
    } else if (state === "partial") {
      partial += 1;
      inclusiveRun = 0;
      normalRun = 0;
    } else if (date !== today) {
      inclusiveRun = 0;
      normalRun = 0;
    }
    normalBest = Math.max(normalBest, normalRun);
    inclusiveBest = Math.max(inclusiveBest, inclusiveRun);
  }
  return {
    planned: dates.length,
    complete,
    partial,
    normal: normalRun || normalBest,
    inclusive: inclusiveRun || inclusiveBest,
    rate: dates.length ? (complete / dates.length) * 100 : 0,
  };
}

export function habitDaySummary(data: Data, date: string): { planned: number; complete: number; progress: number } {
  const planned = data.habits.filter((habit) => !habit.archived && plannedOn(habit, date));
  const complete = planned.filter((habit) => status(habit, recordFor(data, habit, date)) === "complete").length;
  return { planned: planned.length, complete, progress: planned.length ? complete / planned.length : 0 };
}

export function checkinDaySummary(data: Data, date: string): { planned: number; complete: number; progress: number } {
  return checkinView === "sleep" ? sleepDaySummary(data, date) : habitDaySummary(data, date);
}

function makeSelect(label: string, name: string, items: ReadonlyArray<readonly [string, string]>, value: string): HTMLSelectElement {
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

function openHabitEditor(opts: RenderOpts, existing?: Habit): void {
  const today = todayStr();
  const current = existing?.rules[existing.rules.length - 1];
  const title = el("input", { type: "text", required: "true", maxlength: "120", placeholder: "例如：晚间阅读" });
  title.name = "title";
  title.value = existing?.title || "";

  const metric = makeSelect("指标", "metric", [["count", "数量"], ["duration", "时长"], ["event", "完成事件"]], current?.metric.kind || "count");
  const target = el("input", { type: "number", min: "0.000001", step: "any", required: "true" });
  target.name = "target";
  target.value = String(current?.metric.target || 1);
  const unit = el("input", { type: "text", maxlength: "12", placeholder: "次、杯、页…" });
  unit.name = "unit";
  unit.value = current?.metric.unit || "次";
  const targetField = field("目标值", target);
  const unitField = field("单位", unit);
  const refreshMetric = () => {
    const event = metric.value === "event";
    targetField.hidden = event;
    unitField.hidden = event;
    target.required = !event;
    if (metric.value === "duration" && unit.value === "次") unit.value = "分钟";
  };
  metric.addEventListener("change", refreshMetric);

  const schedule = makeSelect(
    "周期",
    "schedule",
    [["daily", "每天"], ["every", "每 N 天"], ["weekdays", "指定星期"], ["monthly", "每月指定日期"]],
    current?.schedule.kind === "every_n_days" ? "every" : current?.schedule.kind === "weekdays" ? "weekdays" : current?.schedule.kind === "monthly" ? "monthly" : "daily",
  );
  const scheduleExtra = el("input", { type: "number", min: "1", max: "31", placeholder: "例如 3 或 31" });
  scheduleExtra.name = "schedule-parameter";
  if (current?.schedule.kind === "every_n_days") scheduleExtra.value = String(current.schedule.interval);
  if (current?.schedule.kind === "monthly") scheduleExtra.value = String(current.schedule.day);
  const chosenDays = new Set(current?.schedule.kind === "weekdays" ? current.schedule.days : [1, 3, 5]);
  const weekdayPicker = el("div", { class: "weekday-picker", role: "group", "aria-label": "星期" });
  WEEKDAY_LABELS.forEach((label, index) => {
    const day = index + 1;
    const button = el("button", { type: "button", class: chosenDays.has(day) ? "is-selected" : "", "aria-pressed": String(chosenDays.has(day)) }, label);
    button.addEventListener("click", () => {
      if (chosenDays.has(day)) chosenDays.delete(day);
      else chosenDays.add(day);
      button.classList.toggle("is-selected", chosenDays.has(day));
      button.setAttribute("aria-pressed", String(chosenDays.has(day)));
    });
    weekdayPicker.append(button);
  });
  const start = el("input", { type: "date", required: "true" });
  start.name = "start";
  start.value = current?.start_date || today;
  const reminderText = el("input", { type: "text", placeholder: "08:00, 14:00, 21:00" });
  reminderText.name = "reminders";
  reminderText.value = existing?.reminders.join(", ") || "";
  const notes = el("textarea", { rows: "2", maxlength: "500", placeholder: "可选说明" });
  notes.name = "notes";
  notes.value = existing?.notes || "";

  const extraField = field(current?.schedule.kind === "monthly" ? "每月几号" : "间隔天数", scheduleExtra);
  const weekdayField = el("div", { class: "field field-wide" }, el("span", { class: "field-label" }, "星期"), weekdayPicker);
  const refreshSchedule = () => {
    extraField.hidden = schedule.value === "daily" || schedule.value === "weekdays";
    weekdayField.hidden = schedule.value !== "weekdays";
    extraField.querySelector("span")!.textContent = schedule.value === "monthly" ? "每月几号" : "间隔天数";
  };
  schedule.addEventListener("change", refreshSchedule);
  refreshSchedule();

  const form = el(
    "form",
    { class: "sheet-form" },
    field("习惯名称", title, true),
    el(
      "div",
      { class: "form-grid-3" },
      field("指标", metric),
      targetField,
      unitField,
      field("周期", schedule),
      extraField,
      field("开始日期", start),
    ),
    weekdayField,
    field("提醒时间（可多个，用逗号分隔）", reminderText, true),
    field("说明", notes, true),
  );
  form.id = "habit-editor-form";
  const save = el("button", { type: "submit", class: "btn btn-primary", form: form.id }, existing ? "保存习惯" : "创建习惯");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const scheduleArg =
      schedule.value === "every"
        ? `every:${scheduleExtra.value}`
        : schedule.value === "weekdays"
          ? `weekdays:${[...chosenDays].sort((a, b) => a - b).join(",")}`
          : schedule.value === "monthly"
            ? `monthly:${scheduleExtra.value}`
            : "daily";
    const args = existing
      ? ["habit", "edit", existing.id, "--title", title.value, "--metric", metric.value, "--target", target.value, "--unit", unit.value, "--schedule", scheduleArg, "--start", start.value, "--remind", reminderText.value.replace(/\s/g, ""), "--notes", notes.value]
      : ["habit", "add", title.value, "--metric", metric.value, "--target", target.value, "--unit", unit.value, "--schedule", scheduleArg, "--start", start.value, "--remind", reminderText.value.replace(/\s/g, ""), "--notes", notes.value];
    save.disabled = true;
    void opts.onCall(args).then((result) => {
      if (result.ok) handle.close();
      else save.disabled = false;
    });
  });

  const handle = openSheet({
    title: existing ? "编辑习惯" : "新建习惯",
    kicker: "习惯打卡",
    body: () => form,
    focus: title,
    actions: (close) => [
      existing
        ? el(
            "button",
            {
              type: "button",
              class: "btn btn-ghost",
              style: "color:var(--red)",
              onclick: () => {
                void confirmDanger("删除这个习惯？", "习惯及其全部打卡记录都会被删除，操作不可恢复。").then((confirmed) => {
                  if (!confirmed) return;
                  void opts.onCall(["habit", "delete", existing.id]).then((result) => {
                    if (result.ok) close();
                  });
                });
              },
            },
            "删除习惯",
          )
        : null,
      el("span", { class: "spacer" }),
      el("button", { type: "button", class: "btn", onclick: close }, "取消"),
      save,
    ],
  });
  refreshMetric();
}

function openEventCheckin(opts: RenderOpts, habit: Habit, date: string, isBackfill: boolean): void {
  const note = el("textarea", { rows: "5", maxlength: "1000", placeholder: "记录今天发生了什么（可选）" });
  note.name = "note";
  const form = el("form", { class: "sheet-form" }, field("打卡记录", note, true));
  form.id = "habit-checkin-form";
  const save = el("button", { type: "submit", class: "btn btn-primary", form: form.id }, isBackfill ? "保存补打" : "完成打卡");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save.disabled = true;
    void opts.onCall(["habit", "check", habit.id, "--date", date, "--note", note.value]).then((result) => {
      if (result.ok) handle.close();
      else save.disabled = false;
    });
  });
  const handle = openSheet({
    title: "记录打卡",
    kicker: `${habit.title} · ${date}${isBackfill ? " · 补打" : ""}`,
    size: "sm",
    body: () => form,
    focus: note,
    actions: (close) => [el("span", { class: "spacer" }), el("button", { type: "button", class: "btn", onclick: close }, "取消"), save],
  });
}

function calendar(data: Data, habit: Habit, month: string, today: string): HTMLElement {
  const first = localDate(`${month}-01`);
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const grid = el("div", { class: "habit-calendar" });
  for (const day of WEEKDAY_LABELS) grid.append(el("span", { class: "habit-calendar-weekday" }, day));
  const offset = first.getDay() === 0 ? 6 : first.getDay() - 1;
  for (let index = 0; index < offset; index += 1) grid.append(el("span"));
  for (let day = 1; day <= lastDay; day += 1) {
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const record = recordFor(data, habit, date);
    const state = plannedOn(habit, date) ? status(habit, record) : "rest";
    const stateText = { complete: "完成", partial: "部分完成", missed: "未完成", rest: "不安排" }[state];
    grid.append(
      el(
        "div",
        {
          class: `habit-calendar-day ${state}${date === today ? " today" : ""}${record?.is_backfill ? " backfill" : ""}`,
          title: `${date} · ${stateText}${record?.is_backfill ? " · 补打" : ""}`,
        },
        String(day),
      ),
    );
  }
  return grid;
}

function punchStrip(data: Data, habit: Habit, today: string, selectedDate: string): HTMLElement {
  const strip = el("div", { class: "punch-strip", role: "img", "aria-label": `最近 ${STRIP_DAYS} 天的打卡情况` });
  const from = new Date(localDate(today));
  from.setDate(from.getDate() - (STRIP_DAYS - 1));
  for (const date of allDates(fmtDate(from), today)) {
    const record = recordFor(data, habit, date);
    const state = plannedOn(habit, date) ? status(habit, record) : "rest";
    const stateText = { complete: "完成", partial: "部分完成", missed: "未完成", rest: "不安排" }[state];
    strip.append(
      el("i", {
        class: `${state}${date === selectedDate ? " is-selected" : ""}`,
        title: `${date} · ${stateText}${record?.is_backfill ? " · 补打" : ""}`,
      }),
    );
  }
  return strip;
}

function habitRow(data: Data, opts: RenderOpts, habit: Habit, selectedDate: string, today: string): HTMLElement {
  const rule = ruleAt(habit, selectedDate)!;
  const record = recordFor(data, habit, selectedDate);
  const state = status(habit, record);
  const eventMetric = rule.metric.kind === "event";
  const past = selectedDate < today;
  const stat = statFor(data, habit, today);

  const input = eventMetric
    ? null
    : el("input", { type: "number", min: "0", step: "any", placeholder: String(rule.metric.target), "aria-label": `${habit.title}完成值` });
  if (input && record && record.value > 0) input.value = String(record.value);

  const punch = el(
    "button",
    {
      class: "punch",
      type: "button",
      title: state === "complete" ? "取消打卡" : past ? "补打" : "打卡",
      "aria-label": state === "complete" ? `取消「${habit.title}」的打卡` : `完成「${habit.title}」打卡`,
      "aria-pressed": String(state === "complete"),
      "data-focus-key": `punch-${habit.id}`,
      onclick: () => {
        if (state === "complete") {
          void opts.onCall(["habit", "uncheck", habit.id, "--date", selectedDate]);
        } else if (eventMetric) {
          openEventCheckin(opts, habit, selectedDate, past);
        } else {
          void opts.onCall(["habit", "check", habit.id, "--date", selectedDate, "--value", input?.value || String(rule.metric.target)]);
        }
      },
    },
    state === "complete" ? icon("check", 20) : null,
  );

  const metaParts = [
    metricText(rule.metric.kind, rule.metric.target, rule.metric.unit),
    scheduleText(rule.schedule),
    habit.reminders.length ? `提醒 ${habit.reminders.join(" / ")}` : "",
    eventMetric && record ? eventRecordText(record) : "",
  ].filter(Boolean);

  return el(
    "article",
    { class: `habit is-${state}` },
    punch,
    el(
      "div",
      { class: "habit-main" },
      el(
        "div",
        { class: "habit-title" },
        el("strong", {}, habit.title),
        state === "partial" ? el("span", { class: "habit-state" }, "部分完成") : null,
        past && state !== "complete" ? el("span", { class: "habit-state is-backfill" }, "补打日期") : null,
      ),
      el("div", { class: "habit-meta" }, metaParts.join(" · ")),
    ),
    el(
      "div",
      { class: "habit-side" },
      input ? el("label", { class: "habit-value" }, input, el("span", { class: "habit-unit" }, rule.metric.unit || (rule.metric.kind === "duration" ? "分钟" : "次"))) : null,
      el("span", { class: "habit-streak", title: `连续 ${stat.normal} 天（不含补打）· 含补打 ${stat.inclusive} 天` }, `连续 ${stat.normal} 天`),
      el("button", { class: "icon-btn", type: "button", "aria-label": `编辑「${habit.title}」`, title: "编辑", onclick: () => openHabitEditor(opts, habit) }, icon("more", 16)),
    ),
    punchStrip(data, habit, today, selectedDate),
  );
}

export function renderHabits(data: Data, opts: RenderOpts, selectedDate: string, query = ""): StageView {
  const today = todayStr();
  const text = query.trim().toLocaleLowerCase();
  const habits = data.habits
    .filter((habit) => showArchived || !habit.archived)
    .filter((habit) => !text || `${habit.title} ${habit.notes}`.toLocaleLowerCase().includes(text));
  const planned = habits.filter((habit) => plannedOn(habit, selectedDate));
  const complete = planned.filter((habit) => status(habit, recordFor(data, habit, selectedDate)) === "complete").length;

  const board = el("div", { class: "habits", "data-scroll": "habits" });
  const rows = el("div", { class: "habit-list" });
  for (const habit of planned) rows.append(habitRow(data, opts, habit, selectedDate, today));
  if (!planned.length) {
    rows.append(
      el(
        "div",
        { class: "habits-empty" },
        el("strong", {}, text ? "没有匹配的习惯" : "这一天没有安排打卡"),
        el("span", {}, text ? "换个关键词试试。" : "可以创建每天、每 N 天、每周或每月习惯。"),
      ),
    );
  }
  board.append(
    el(
      "div",
      { class: "habits-head" },
      el("h3", {}, "该做的打卡"),
      el("span", { class: "lane-count" }, `${complete} / ${planned.length}`),
      el("button", { class: "btn btn-sm btn-ghost", type: "button", onclick: () => { showArchived = !showArchived; window.__dailyflow.rerender(); } }, showArchived ? "隐藏停用" : "显示停用"),
      el("button", { class: "btn btn-sm btn-primary", type: "button", onclick: () => openHabitEditor(opts) }, icon("plus", 14), "新建习惯"),
    ),
    rows,
  );

  // —— 历史：选一个习惯，看它这个月的打卡格 ——
  const active = data.habits.filter((habit) => !habit.archived);
  const historyHabit = active.find((habit) => habit.id === historyHabitId) || active[0];
  if (historyHabit) {
    historyHabitId = historyHabit.id;
    const historySelect = makeSelect("历史习惯", "history-habit", active.map((habit) => [habit.id, habit.title] as const), historyHabit.id);
    historySelect.addEventListener("change", () => {
      historyHabitId = historySelect.value;
      window.__dailyflow.rerender();
    });
    board.append(
      el(
        "section",
        { class: "habit-history" },
        el(
          "div",
          { class: "habit-history-head" },
          el("h3", {}, monthLabel(selectedDate)),
          el(
            "div",
            { class: "habit-history-controls" },
            el(
              "span",
              { class: "habit-legend", "aria-hidden": "true" },
              el("span", {}, el("i", { class: "complete" }), "完成"),
              el("span", {}, el("i", { class: "partial" }), "部分"),
              el("span", {}, el("i", { class: "missed" }), "未完成"),
            ),
            historySelect,
          ),
        ),
        calendar(data, historyHabit, selectedDate.slice(0, 7), today),
      ),
    );
  }

  const aside = [
    summarySection(
      "完成情况",
      active.map((habit) => {
        const stat = statFor(data, habit, today);
        return {
          label: habit.title,
          value: `${stat.rate.toFixed(0)}%`,
          note: `${stat.complete}/${stat.planned} · 连续 ${stat.normal} 天`,
          tone: stat.planned > 0 && stat.rate >= 80 ? "is-good" : undefined,
        };
      }),
    ),
  ];
  return { main: board, aside, count: planned.length };
}

export function renderCheckin(data: Data, opts: RenderOpts, selectedDate: string, query = ""): StageView {
  const tabs = el("div", { class: "seg checkin-tabs", role: "tablist", "aria-label": "打卡类型" });
  for (const [value, label] of [["habits", "习惯"], ["sleep", "作息"]] as const) {
    tabs.append(
      el(
        "button",
        {
          type: "button",
          role: "tab",
          class: checkinView === value ? "is-active" : "",
          "aria-selected": String(checkinView === value),
          onclick: () => {
            if (checkinView === value) return;
            checkinView = value;
            window.__dailyflow.rerender();
          },
        },
        label,
      ),
    );
  }
  const view = checkinView === "sleep" ? renderSleep(data, opts, selectedDate) : renderHabits(data, opts, selectedDate, query);
  const main = el("div", { class: "checkin", "data-scroll": "checkin" }, tabs, view.main);
  return { main, aside: view.aside, count: view.count };
}

/** 今日视图侧栏里的紧凑打卡行 */
export function habitLane(data: Data, opts: RenderOpts, selectedDate: string): HTMLElement {
  const today = todayStr();
  const planned = data.habits.filter((habit) => !habit.archived && plannedOn(habit, selectedDate));
  const complete = planned.filter((habit) => status(habit, recordFor(data, habit, selectedDate)) === "complete").length;
  const list = el("div", { class: "lane-list" });

  for (const habit of planned) {
    const rule = ruleAt(habit, selectedDate)!;
    const record = recordFor(data, habit, selectedDate);
    const state = status(habit, record);
    const eventMetric = rule.metric.kind === "event";
    const progress = eventMetric
      ? record
        ? "已打卡"
        : "未打卡"
      : `${amount(record?.value || 0)} / ${amount(rule.metric.target)} ${rule.metric.unit || (rule.metric.kind === "duration" ? "分钟" : "次")}`;
    list.append(
      el(
        "div",
        { class: `punch-row is-${state}` },
        el("span", { class: "punch-mini", "aria-hidden": "true" }),
        el("div", { class: "punch-copy" }, el("span", { class: "punch-name" }, habit.title), el("span", { class: "punch-meta" }, progress)),
        el(
          "button",
          {
            class: `btn btn-sm${state === "complete" ? " btn-ghost" : ""}`,
            type: "button",
            "data-focus-key": `lane-punch-${habit.id}`,
            onclick: () => {
              if (state === "complete") {
                void opts.onCall(["habit", "uncheck", habit.id, "--date", selectedDate]);
              } else if (eventMetric) {
                openEventCheckin(opts, habit, selectedDate, selectedDate < today);
              } else {
                void opts.onCall(["habit", "check", habit.id, "--date", selectedDate, "--value", String(rule.metric.target)]);
              }
            },
          },
          state === "complete" ? "已完成" : selectedDate < today ? "补打" : "打卡",
        ),
      ),
    );
  }

  return el(
    "section",
    { class: "lane-section" },
    el(
      "h3",
      { class: "lane-title" },
      selectedDate === today ? "今日打卡" : "当日打卡",
      el("span", { class: "lane-count" }, `${complete} / ${planned.length}`),
      el("button", { class: "lane-link", type: "button", onclick: () => window.__dailyflow.setWorkspace("habits") }, "全部"),
    ),
    planned.length ? list : el("p", { class: "lane-empty" }, "这一天没有安排打卡。"),
  );
}
