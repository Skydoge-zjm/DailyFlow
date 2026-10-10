import type { Data, Habit, HabitMetricKind, HabitRecord, HabitRule, HabitSchedule } from "./types.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { renderSleep, sleepDaySummary } from "./ui-sleep.ts";
import { confirmDanger } from "./confirm-dialog.ts";

let showArchived = false;
let historyHabitId = "";
let checkinView: "habits" | "sleep" = "habits";

function dateText(date: Date): string {
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
function localDate(value: string): Date { return new Date(value + "T00:00:00"); }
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
function metricText(kind: HabitMetricKind, value: number, unit: string): string {
  if (kind === "event") return "打卡项目";
  const amount = Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
  return amount + " " + (unit || (kind === "duration" ? "分钟" : "次"));
}
function eventRecordText(record: HabitRecord | undefined): string {
  if (!record?.recorded_at) return "";
  const time = record.recorded_at.slice(11, 16);
  const note = record.entries[record.entries.length - 1]?.note?.trim();
  return "已打卡 " + (time || "刚刚") + (note ? " · " + note : "");
}
function scheduleText(schedule: HabitSchedule): string {
  if (schedule.kind === "daily") return "每天";
  if (schedule.kind === "every_n_days") return "每 " + schedule.interval + " 天";
  if (schedule.kind === "monthly") return "每月 " + schedule.day + " 日";
  return "每周 " + schedule.days.map((day) => ["一", "二", "三", "四", "五", "六", "日"][day - 1]).join("、");
}
function allDates(from: Date, to: Date): Date[] {
  const result: Date[] = [];
  for (const cursor = new Date(from); cursor <= to; cursor.setDate(cursor.getDate() + 1)) result.push(new Date(cursor));
  return result;
}
function statFor(data: Data, habit: Habit, today: string) {
  const start = habit.rules[0]?.start_date || today;
  const dates = allDates(localDate(start), localDate(today)).filter((date) => plannedOn(habit, dateText(date)));
  let complete = 0;
  let partial = 0;
  let normal = 0;
  let inclusive = 0;
  let normalRun = 0;
  let inclusiveRun = 0;
  for (const date of dates) {
    const text = dateText(date);
    const record = recordFor(data, habit, text);
    const state = status(habit, record);
    if (state === "complete") {
      complete += 1;
      inclusiveRun += 1;
      normalRun = record?.is_backfill ? 0 : normalRun + 1;
    } else if (state === "partial") {
      partial += 1; inclusiveRun = 0; normalRun = 0;
    } else if (text !== today) {
      inclusiveRun = 0; normalRun = 0;
    }
    inclusive = Math.max(inclusive, inclusiveRun);
    normal = Math.max(normal, normalRun);
  }
  return { planned: dates.length, complete, partial, normal: normalRun || normal, inclusive: inclusiveRun || inclusive, rate: dates.length ? complete / dates.length * 100 : 0 };
}

export function habitDaySummary(data: Data, date: string): { planned: number; complete: number; progress: number } {
  const planned = data.habits.filter((habit) => !habit.archived && plannedOn(habit, date));
  const complete = planned.filter((habit) => status(habit, recordFor(data, habit, date)) === "complete").length;
  return { planned: planned.length, complete, progress: planned.length ? complete / planned.length : 0 };
}

export function checkinDaySummary(data: Data, date: string): { planned: number; complete: number; progress: number } {
  return checkinView === "sleep" ? sleepDaySummary(data, date) : habitDaySummary(data, date);
}
export function isSleepCheckinView(): boolean { return checkinView === "sleep"; }

function openHabitEditor(opts: RenderOpts, existing?: Habit): void {
  const today = dateText(new Date());
  const current = existing?.rules[existing.rules.length - 1];
  const backdrop = el("div", { class: "habit-modal-backdrop" });
  const panel = el("section", { class: "habit-modal", role: "dialog", "aria-modal": "true" });
  const form = el("form", { class: "habit-form" });
  const title = el("input", { class: "habit-form-title", required: "true", maxlength: "120", placeholder: "例如：晚间阅读" }) as HTMLInputElement;
  title.value = existing?.title || "";
  const metric = document.createElement("select");
  metric.append(new Option("完成事件", "event"), new Option("数量", "count"), new Option("时长", "duration"));
  metric.value = current?.metric.kind || "count";
  const target = el("input", { type: "number", min: "0.000001", step: "any", required: "true" }) as HTMLInputElement;
  target.value = String(current?.metric.target || 1);
  const unit = el("input", { maxlength: "12", placeholder: "次、杯、页…" }) as HTMLInputElement;
  unit.value = current?.metric.unit || "次";
  const targetLabel = el("label", { class: "habit-field" }, el("span", {}, "目标值"), target);
  const unitLabel = el("label", { class: "habit-field" }, el("span", {}, "单位"), unit);
  const refreshMetric = () => {
    const eventMetric = metric.value === "event";
    targetLabel.hidden = eventMetric;
    unitLabel.hidden = eventMetric;
    target.required = !eventMetric;
    if (metric.value === "duration" && unit.value === "次") unit.value = "分钟";
  };
  metric.addEventListener("change", refreshMetric);

  const schedule = document.createElement("select");
  schedule.append(new Option("每天", "daily"), new Option("每 N 天", "every"), new Option("指定星期", "weekdays"), new Option("每月指定日期", "monthly"));
  const selectedSchedule = current?.schedule;
  schedule.value = selectedSchedule?.kind === "every_n_days" ? "every" : selectedSchedule?.kind === "weekdays" ? "weekdays" : selectedSchedule?.kind === "monthly" ? "monthly" : "daily";
  const scheduleExtra = el("input", { type: "number", min: "1", max: "31", placeholder: "例如 3 或 31" }) as HTMLInputElement;
  if (selectedSchedule?.kind === "every_n_days") scheduleExtra.value = String(selectedSchedule.interval);
  if (selectedSchedule?.kind === "monthly") scheduleExtra.value = String(selectedSchedule.day);
  const chosenDays = new Set(selectedSchedule?.kind === "weekdays" ? selectedSchedule.days : [1, 3, 5]);
  const weekdayBox = el("div", { class: "habit-weekday-picker" });
  ["一", "二", "三", "四", "五", "六", "日"].forEach((label, index) => {
    const day = index + 1;
    const button = el("button", { type: "button", class: "habit-weekday" + (chosenDays.has(day) ? " is-selected" : "") }, label);
    button.addEventListener("click", () => { if (chosenDays.has(day)) chosenDays.delete(day); else chosenDays.add(day); button.classList.toggle("is-selected", chosenDays.has(day)); });
    weekdayBox.append(button);
  });
  const start = el("input", { type: "date", required: "true" }) as HTMLInputElement;
  start.value = current?.start_date || today;
  const reminderText = el("input", { placeholder: "08:00, 14:00, 21:00", value: existing?.reminders.join(", ") || "" }) as HTMLInputElement;
  const notes = el("textarea", { rows: "2", maxlength: "500", placeholder: "可选说明" }) as HTMLTextAreaElement;
  notes.value = existing?.notes || "";
  const extraLabel = el("label", { class: "habit-field" }, el("span", {}, "周期参数"), scheduleExtra);
  const weekdayLabel = el("div", { class: "habit-field habit-field-wide" }, el("span", { class: "habit-label" }, "星期"), weekdayBox);
  const refreshSchedule = () => { extraLabel.hidden = schedule.value === "daily" || schedule.value === "weekdays"; weekdayLabel.hidden = schedule.value !== "weekdays"; };
  schedule.addEventListener("change", refreshSchedule);
  refreshSchedule();
  const close = () => { backdrop.remove(); panel.remove(); };
  const save = el("button", { type: "submit", class: "primary-btn" }, existing ? "保存习惯" : "创建习惯");
  const deleteButton = existing ? el("button", { type: "button", class: "habit-delete-button", onclick: () => {
    void confirmDanger("删除这个习惯？", "习惯及其全部打卡记录都会被删除，操作不可恢复。").then((confirmed) => {
      if (!confirmed) return;
      void opts.onCall(["habit", "delete", existing.id]).then((result) => { if (result.ok) close(); });
    });
  } }, "删除习惯") : null;
  form.append(
    el("label", { class: "habit-field habit-field-wide" }, el("span", {}, "习惯名称"), title),
    el("div", { class: "habit-form-grid" },
      el("label", { class: "habit-field" }, el("span", {}, "指标"), metric),
      targetLabel,
      unitLabel,
      el("label", { class: "habit-field" }, el("span", {}, "周期"), schedule),
      extraLabel,
      el("label", { class: "habit-field" }, el("span", {}, "开始日期"), start),
    ),
    weekdayLabel,
    el("label", { class: "habit-field habit-field-wide" }, el("span", {}, "提醒时间（可多个）"), reminderText),
    el("label", { class: "habit-field habit-field-wide" }, el("span", {}, "说明"), notes),
    el("div", { class: "habit-form-actions" }, deleteButton, el("button", { type: "button", class: "mini-btn", onclick: close }, "取消"), save),
  );
  refreshMetric();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const scheduleArg = schedule.value === "every" ? "every:" + scheduleExtra.value : schedule.value === "weekdays" ? "weekdays:" + [...chosenDays].sort((a, b) => a - b).join(",") : schedule.value === "monthly" ? "monthly:" + scheduleExtra.value : "daily";
    const args = existing
      ? ["habit", "edit", existing.id, "--title", title.value, "--metric", metric.value, "--target", target.value, "--unit", unit.value, "--schedule", scheduleArg, "--start", start.value, "--remind", reminderText.value.replace(/\s/g, ""), "--notes", notes.value]
      : ["habit", "add", title.value, "--metric", metric.value, "--target", target.value, "--unit", unit.value, "--schedule", scheduleArg, "--start", start.value, "--remind", reminderText.value.replace(/\s/g, ""), "--notes", notes.value];
    save.disabled = true;
    void opts.onCall(args).then((result) => { if (result.ok) close(); else save.disabled = false; });
  });
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
  panel.append(el("div", { class: "habit-modal-heading" }, el("div", {}, el("span", { class: "settings-eyebrow" }, "HABITS"), el("h2", {}, existing ? "编辑习惯" : "新建习惯")), el("button", { type: "button", class: "cli-path-close", "aria-label": "关闭", onclick: close }, "×")), form);
  document.body.append(backdrop, panel);
  title.focus({ preventScroll: true });
}

function openEventCheckin(opts: RenderOpts, habit: Habit, date: string, isBackfill: boolean): void {
  const backdrop = el("div", { class: "habit-modal-backdrop" });
  const panel = el("section", { class: "habit-modal", role: "dialog", "aria-modal": "true" });
  const form = el("form", { class: "habit-form" });
  const note = el("textarea", { rows: "5", maxlength: "1000", placeholder: "记录今天发生了什么（可选）" }) as HTMLTextAreaElement;
  const close = () => { backdrop.remove(); panel.remove(); };
  const save = el("button", { type: "submit", class: "primary-btn" }, isBackfill ? "保存补打" : "完成打卡");
  form.append(
    el("p", { class: "habit-checkin-context" }, habit.title + " · " + date + (isBackfill ? " · 补打" : "")),
    el("label", { class: "habit-field habit-field-wide" }, el("span", {}, "打卡记录"), note),
    el("div", { class: "habit-form-actions" }, el("button", { type: "button", class: "mini-btn", onclick: close }, "取消"), save),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save.disabled = true;
    void opts.onCall(["habit", "check", habit.id, "--date", date, "--note", note.value]).then((result) => { if (result.ok) close(); else save.disabled = false; });
  });
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
  panel.append(el("div", { class: "habit-modal-heading" }, el("div", {}, el("span", { class: "settings-eyebrow" }, "CHECK-IN"), el("h2", {}, "记录打卡")), el("button", { type: "button", class: "cli-path-close", "aria-label": "关闭", onclick: close }, "×")), form);
  document.body.append(backdrop, panel);
  note.focus({ preventScroll: true });
}

function calendar(data: Data, habit: Habit, month: string, today: string): HTMLElement {
  const first = localDate(month + "-01");
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const grid = el("div", { class: "habit-calendar-grid" });
  ["一", "二", "三", "四", "五", "六", "日"].forEach((day) => grid.append(el("span", { class: "habit-calendar-weekday" }, day)));
  const offset = first.getDay() === 0 ? 6 : first.getDay() - 1;
  for (let i = 0; i < offset; i += 1) grid.append(el("span", { class: "habit-calendar-empty" }));
  for (let day = 1; day <= lastDay; day += 1) {
    const date = month + "-" + String(day).padStart(2, "0");
    const record = recordFor(data, habit, date);
    const state = plannedOn(habit, date) ? status(habit, record) : "rest";
    grid.append(el("div", { class: "habit-calendar-day " + state + (date === today ? " today" : "") + (record?.is_backfill ? " backfill" : ""), title: date + (record?.is_backfill ? " · 补打" : "") }, String(day)));
  }
  return grid;
}

export function renderHabits(data: Data, opts: RenderOpts, selectedDate: string, query = ""): { element: HTMLElement; count: number; todayComplete: number; todayPlanned: number } {
  const today = dateText(new Date());
  const habits = data.habits.filter((habit) => showArchived || !habit.archived).filter((habit) => !query.trim() || (habit.title + " " + habit.notes).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const planned = habits.filter((habit) => plannedOn(habit, selectedDate));
  const complete = planned.filter((habit) => status(habit, recordFor(data, habit, selectedDate)) === "complete").length;
  const board = el("div", { class: "habits-board" });
  const rows = el("div", { class: "habit-list" });
  for (const habit of planned) {
    const rule = ruleAt(habit, selectedDate)!;
    const record = recordFor(data, habit, selectedDate);
    const state = status(habit, record);
    const eventMetric = rule.metric.kind === "event";
    const input = eventMetric ? null : el("input", { class: "habit-value-input", type: "number", min: "0", step: "any", placeholder: String(rule.metric.target), "aria-label": habit.title + "完成值" }) as HTMLInputElement;
    if (input && record && record.value > 0) input.value = String(record.value);
    const past = selectedDate < today;
    const action = el("button", { type: "button", class: "habit-action " + (state === "complete" ? "is-done" : ""), onclick: () => {
      if (state === "complete") {
        void opts.onCall(["habit", "uncheck", habit.id, "--date", selectedDate]);
      } else if (eventMetric) {
        openEventCheckin(opts, habit, selectedDate, past);
      } else {
        void opts.onCall(["habit", "check", habit.id, "--date", selectedDate, "--value", input?.value || String(rule.metric.target)]);
      }
    } }, state === "complete" ? "已完成" : past ? "补打" : "完成");
    const stat = statFor(data, habit, today);
    rows.append(el("article", { class: "habit-row " + state },
      el("span", { class: "habit-status-mark", "aria-hidden": "true" }),
      el("div", { class: "habit-row-main" }, el("div", { class: "habit-row-title" }, el("strong", {}, habit.title), state === "partial" ? el("span", { class: "habit-status-text partial" }, "部分完成") : past ? el("span", { class: "habit-status-text backfill" }, "补打日期") : null), el("div", { class: "habit-row-meta" }, metricText(rule.metric.kind, rule.metric.target, rule.metric.unit) + " · " + scheduleText(rule.schedule) + (habit.reminders.length ? " · " + habit.reminders.join(" / ") : "") + (eventMetric && record ? " · " + eventRecordText(record) : "")), el("div", { class: "habit-row-streak" }, "正常 " + stat.normal + " · 含补打 " + stat.inclusive)),
      el("div", { class: "habit-row-actions" }, input, eventMetric ? null : el("span", { class: "habit-unit" }, rule.metric.unit), action, el("button", { type: "button", class: "habit-icon-action", "aria-label": "编辑 " + habit.title, onclick: () => openHabitEditor(opts, habit) }, "···")),
    ));
  }
  if (!planned.length) rows.append(el("div", { class: "habits-empty" }, el("strong", {}, "这一天没有安排打卡"), el("span", {}, "可以创建每天、每 N 天、每周或每月习惯。")));
  const active = data.habits.filter((habit) => !habit.archived);
  const cards = active.slice(0, 6).map((habit) => { const stat = statFor(data, habit, today); return el("div", { class: "habit-stat-row" }, el("span", {}, habit.title), el("span", {}, stat.complete + "/" + stat.planned + " · " + stat.rate.toFixed(0) + "%"), el("span", { class: "habit-stat-streak" }, stat.normal + " 天")); });
  const firstHabit = active.find((habit) => habit.id === historyHabitId) || active[0];
  if (firstHabit) historyHabitId = firstHabit.id;
  const historySelect = document.createElement("select");
  historySelect.setAttribute("aria-label", "历史习惯");
  active.forEach((habit) => historySelect.append(new Option(habit.title, habit.id)));
  if (firstHabit) historySelect.value = firstHabit.id;
  historySelect.addEventListener("change", () => { historyHabitId = historySelect.value; window.__dailyflow.rerender(true); });
  board.append(el("div", { class: "habits-board-heading" }, el("h3", {}, "该做的打卡"), el("button", { type: "button", class: "primary-btn", onclick: () => openHabitEditor(opts) }, "+ 新建习惯")), rows);
  if (firstHabit) board.append(el("section", { class: "habit-history-strip" }, el("div", { class: "habit-history-heading" }, el("div", {}, el("span", { class: "section-kicker" }, "历史"), el("h3", {}, selectedDate.slice(0, 4) + "年" + selectedDate.slice(5, 7) + "月")), el("div", { class: "habit-history-controls" }, historySelect, el("span", { class: "habit-legend" }, "● 完成　◐ 部分　○ 未完成　· 补打"))), calendar(data, firstHabit, selectedDate.slice(0, 7), today)));
  if (cards.length) board.append(el("section", { class: "habit-stats-list" }, el("div", { class: "habit-history-heading" }, el("div", {}, el("span", { class: "section-kicker" }, "概览"), el("h3", {}, "完成情况")), el("button", { type: "button", class: "mini-btn", onclick: () => { showArchived = !showArchived; window.__dailyflow.rerender(true); } }, showArchived ? "隐藏停用" : "显示停用")), ...cards));
  return { element: board, count: planned.length, todayComplete: complete, todayPlanned: planned.length };
}

export function renderCheckin(data: Data, opts: RenderOpts, selectedDate: string, query = ""): { element: HTMLElement; count: number; todayComplete: number; todayPlanned: number } {
  const habitView = renderHabits(data, opts, selectedDate, query);
  const sleepView = renderSleep(data, opts, selectedDate);
  const tabs = el("div", { class: "checkin-subnav", role: "tablist", "aria-label": "打卡类型" });
  for (const [value, label] of [["habits", "习惯"], ["sleep", "作息"]] as const) {
    const button = el("button", { type: "button", role: "tab", class: "checkin-subtab" + (checkinView === value ? " active" : ""), "aria-selected": String(checkinView === value) }, label);
    button.addEventListener("click", () => { checkinView = value; window.__dailyflow.rerender(true); });
    tabs.append(button);
  }
  const view = checkinView === "sleep" ? sleepView : habitView;
  const wrapper = el("div", { class: "checkin-workspace" }, tabs, view.element);
  return { element: wrapper, count: view.count, todayComplete: view.todayComplete, todayPlanned: view.todayPlanned };
}
