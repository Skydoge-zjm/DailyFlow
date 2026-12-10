// 作息：把一晚画成一条「夜行带」（20:00 → 次日 12:00），目标睡眠是浅色窗，实际睡眠是实心段
import type { Data, SleepPlan, SleepRecord } from "./types.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { fmtDate, minutesOf } from "./dates.ts";
import { openSheet } from "./sheet.ts";
import { confirmDanger } from "./confirm-dialog.ts";
import { summarySection, type StageView } from "./ui-lane.ts";

const BAND_START = 20 * 60;
const BAND_MINUTES = 16 * 60;
const SCALE = ["20", "22", "0", "2", "4", "6", "8", "10", "12"];

function recordFor(data: Data, plan: SleepPlan, sleepDate: string): SleepRecord | undefined {
  return data.sleep_records.find((record) => record.plan_id === plan.id && record.sleep_date === sleepDate);
}

function status(record: SleepRecord | undefined): "pending" | "sleeping" | "complete" {
  if (record?.fell_asleep_at && record.woke_at) return "complete";
  if (record?.fell_asleep_at) return "sleeping";
  return "pending";
}

function timePart(value: string | null | undefined): string {
  return value?.slice(11, 16) || "—";
}

function durationText(record: SleepRecord | undefined): string {
  if (!record?.fell_asleep_at || !record.woke_at) return record?.fell_asleep_at ? "睡眠中" : "尚未开始";
  const start = new Date(record.fell_asleep_at.replace(" ", "T"));
  const end = new Date(record.woke_at.replace(" ", "T"));
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
  return `${Math.floor(minutes / 60)} 小时 ${String(minutes % 60).padStart(2, "0")} 分`;
}

/** 距离当晚 20:00 的分钟数，落在 0–16 小时之间 */
function bandOffset(dateTime: string | null | undefined, sleepDate: string): number | undefined {
  if (!dateTime) return undefined;
  const start = new Date(`${sleepDate}T20:00:00`).getTime();
  const value = new Date(dateTime.replace(" ", "T")).getTime();
  if (Number.isNaN(value)) return undefined;
  return Math.max(0, Math.min(BAND_MINUTES, (value - start) / 60000));
}

function localNow(): string {
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
  return `${fmtDate(now)}T${time}`;
}

function clockOffset(time: string): number {
  return (minutesOf(time) - BAND_START + 1440) % 1440;
}

function defaultLogDateTime(date: string, time: string, bedtime: string): string {
  const base = new Date(`${date}T00:00:00`);
  if (time <= bedtime) base.setDate(base.getDate() + 1);
  const nextDate = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`;
  return `${nextDate}T${time}`;
}

function field(label: string, control: HTMLElement, wide = false): HTMLElement {
  const node = el("label", { class: `field${wide ? " field-wide" : ""}` }, el("span", {}, label), control);
  control.setAttribute("aria-label", label);
  return node;
}

function openSleepPlanEditor(opts: RenderOpts, existing?: SleepPlan): void {
  const title = el("input", { type: "text", required: "true", maxlength: "120", placeholder: "例如：夜间作息" });
  title.name = "title";
  title.value = existing?.title || "";
  const bedtime = el("input", { type: "time", required: "true" });
  bedtime.name = "bedtime";
  bedtime.value = existing?.bedtime || "23:00";
  const wake = el("input", { type: "time", required: "true" });
  wake.name = "wake";
  wake.value = existing?.wake_time || "07:00";
  const bedReminder = el("input", { type: "text", placeholder: "22:30" });
  bedReminder.name = "bedtime-reminders";
  bedReminder.value = existing?.bedtime_reminders.join(", ") || "";
  const wakeReminder = el("input", { type: "text", placeholder: "07:00" });
  wakeReminder.name = "wake-reminders";
  wakeReminder.value = existing?.wake_reminders.join(", ") || "";

  const form = el(
    "form",
    { class: "sheet-form" },
    field("作息项目名称", title, true),
    el(
      "div",
      { class: "form-grid" },
      field("目标入睡", bedtime),
      field("目标起床", wake),
      field("入睡提醒（可多个）", bedReminder),
      field("起床提醒（可多个）", wakeReminder),
    ),
    el("p", { class: "form-hint" }, "凌晨 06:00 前开始的睡眠，默认归入前一天晚上。"),
  );
  form.id = "sleep-plan-form";
  const save = el("button", { type: "submit", class: "btn btn-primary", form: form.id }, existing ? "保存作息" : "创建作息");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const args = existing
      ? ["sleep", "edit", existing.id, "--title", title.value, "--bedtime", bedtime.value, "--wake", wake.value, "--remind-bedtime", bedReminder.value.replace(/\s/g, ""), "--remind-wake", wakeReminder.value.replace(/\s/g, "")]
      : ["sleep", "add", title.value, "--bedtime", bedtime.value, "--wake", wake.value, "--remind-bedtime", bedReminder.value.replace(/\s/g, ""), "--remind-wake", wakeReminder.value.replace(/\s/g, "")];
    save.disabled = true;
    void opts.onCall(args).then((result) => {
      if (result.ok) handle.close();
      else save.disabled = false;
    });
  });

  const handle = openSheet({
    title: existing ? "编辑作息" : "新建作息项目",
    kicker: "作息打卡",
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
                void confirmDanger("删除这个作息项目？", "作息项目及其全部睡眠记录都会被删除，操作不可恢复。").then((confirmed) => {
                  if (!confirmed) return;
                  void opts.onCall(["sleep", "delete", existing.id]).then((result) => {
                    if (result.ok) close();
                  });
                });
              },
            },
            "删除作息",
          )
        : null,
      el("span", { class: "spacer" }),
      el("button", { type: "button", class: "btn", onclick: close }, "取消"),
      save,
    ],
  });
}

function openSleepLog(opts: RenderOpts, plan: SleepPlan, sleepDate: string, existing?: SleepRecord): void {
  const asleep = el("input", { type: "datetime-local", required: "true" });
  asleep.name = "asleep";
  const wake = el("input", { type: "datetime-local", required: "true" });
  wake.name = "wake";
  const note = el("textarea", { rows: "3", maxlength: "1000", placeholder: "可选备注，例如：今天睡得比较沉" });
  note.name = "note";
  const toInput = (value: string | null | undefined) => (value ? value.slice(0, 16) : "");
  asleep.value = toInput(existing?.fell_asleep_at) || `${sleepDate}T${plan.bedtime}`;
  wake.value = toInput(existing?.woke_at) || defaultLogDateTime(sleepDate, plan.wake_time, plan.bedtime);
  note.value = existing?.note || "";

  const form = el(
    "form",
    { class: "sheet-form" },
    el("div", { class: "form-grid" }, field("入睡时间", asleep), field("起床时间", wake)),
    field("备注", note, true),
  );
  form.id = "sleep-log-form";
  const save = el("button", { type: "submit", class: "btn btn-primary", form: form.id }, "保存作息记录");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save.disabled = true;
    void opts.onCall(["sleep", "log", plan.id, "--date", sleepDate, "--asleep", asleep.value, "--wake", wake.value, "--note", note.value]).then((result) => {
      if (result.ok) handle.close();
      else save.disabled = false;
    });
  });

  const handle = openSheet({
    title: "补录作息",
    kicker: `${plan.title} · ${sleepDate} 晚`,
    body: () => form,
    focus: asleep,
    actions: (close) => [el("span", { class: "spacer" }), el("button", { type: "button", class: "btn", onclick: close }, "取消"), save],
  });
}

export function sleepDaySummary(data: Data, date: string): { planned: number; complete: number; progress: number } {
  const plans = data.sleep_plans.filter((plan) => !plan.archived);
  const complete = plans.filter((plan) => status(recordFor(data, plan, date)) === "complete").length;
  return { planned: plans.length, complete, progress: plans.length ? complete / plans.length : 0 };
}

function planSection(data: Data, opts: RenderOpts, plan: SleepPlan, selectedDate: string): HTMLElement {
  const record = recordFor(data, plan, selectedDate);
  const state = status(record);

  const bedOffset = clockOffset(plan.bedtime);
  const wakeOffset = clockOffset(plan.wake_time);
  const targetWidth = Math.max(0, (wakeOffset > bedOffset ? wakeOffset : BAND_MINUTES) - bedOffset);

  const asleepOffset = bandOffset(record?.fell_asleep_at, selectedDate);
  let actual: HTMLElement | null = null;
  if (asleepOffset !== undefined) {
    const endOffset = bandOffset(record?.woke_at, selectedDate) ?? Math.max(asleepOffset, bandOffset(localNow(), selectedDate) ?? BAND_MINUTES);
    actual = el("div", {
      class: "sleep-band-actual",
      style: `left:${(asleepOffset / BAND_MINUTES) * 100}%;width:${Math.max(1, ((endOffset - asleepOffset) / BAND_MINUTES) * 100)}%`,
    });
  }

  const primary =
    state === "pending"
      ? el("button", { type: "button", class: "btn btn-primary", onclick: () => void opts.onCall(["sleep", "start", plan.id, "--date", selectedDate]) }, "开始睡眠")
      : state === "sleeping"
        ? el("button", { type: "button", class: "btn btn-primary", onclick: () => void opts.onCall(["sleep", "wake", plan.id, "--date", selectedDate]) }, "起床")
        : el("button", { type: "button", class: "btn", onclick: () => openSleepLog(opts, plan, selectedDate, record) }, "编辑记录");

  return el(
    "section",
    { class: "sleep-plan" },
    el(
      "div",
      { class: "sleep-head" },
      el("h3", {}, plan.title),
      el("span", { class: `sleep-state is-${state}` }, el("i"), { pending: "等待开始", sleeping: "已入睡", complete: "已完成" }[state]),
      el("button", { type: "button", class: "btn btn-sm btn-ghost", onclick: () => openSleepPlanEditor(opts, plan) }, "设置"),
    ),
    el(
      "div",
      { class: "sleep-band", role: "img", "aria-label": `目标 ${plan.bedtime} 入睡，${plan.wake_time} 起床` },
      el("div", { class: "sleep-band-scale", "aria-hidden": "true" }, ...SCALE.map((label) => el("span", {}, label))),
      el(
        "div",
        { class: "sleep-band-track" },
        el("div", { class: "sleep-band-target", style: `left:${(bedOffset / BAND_MINUTES) * 100}%;width:${(targetWidth / BAND_MINUTES) * 100}%` }),
        actual,
      ),
    ),
    el(
      "div",
      { class: "sleep-readout" },
      el("div", {}, el("span", {}, "目标"), el("strong", {}, `${plan.bedtime} → ${plan.wake_time}`)),
      el("div", {}, el("span", {}, "实际"), el("strong", {}, record?.fell_asleep_at ? `${timePart(record.fell_asleep_at)} → ${timePart(record.woke_at)}` : "—")),
      el("div", {}, el("span", {}, "时长"), el("strong", {}, durationText(record))),
    ),
    record?.note ? el("p", { class: "sleep-note" }, record.note) : null,
    el(
      "div",
      { class: "sleep-actions" },
      primary,
      state === "complete" ? null : el("button", { type: "button", class: "btn btn-ghost", onclick: () => openSleepLog(opts, plan, selectedDate, record) }, "补录作息"),
    ),
  );
}

export function renderSleep(data: Data, opts: RenderOpts, selectedDate: string): StageView {
  const plans = data.sleep_plans.filter((plan) => !plan.archived);
  const board = el("div", { class: "sleep" });
  if (!plans.length) {
    board.append(
      el("div", { class: "habits-empty" }, el("strong", {}, "还没有作息项目"), el("span", {}, "设置目标入睡和起床时间，开始记录每晚的作息。")),
      el("button", { type: "button", class: "btn btn-primary", onclick: () => openSleepPlanEditor(opts) }, "新建作息项目"),
    );
    return { main: board, aside: [], count: 0 };
  }

  let complete = 0;
  const rows: Array<{ label: string; value: string; note?: string; tone?: "is-alert" | "is-good" }> = [];
  for (const plan of plans) {
    const record = recordFor(data, plan, selectedDate);
    const state = status(record);
    if (state === "complete") complete += 1;
    rows.push({
      label: plan.title,
      value: { pending: "未开始", sleeping: "睡眠中", complete: "已完成" }[state],
      note: record?.fell_asleep_at ? durationText(record) : `目标 ${plan.bedtime} → ${plan.wake_time}`,
      tone: state === "complete" ? "is-good" : undefined,
    });
    board.append(planSection(data, opts, plan, selectedDate));

    const recent = data.sleep_records
      .filter((item) => item.plan_id === plan.id)
      .sort((a, b) => b.sleep_date.localeCompare(a.sleep_date))
      .slice(0, 7);
    if (recent.length) {
      board.append(
        el(
          "section",
          { class: "sleep-history" },
          el("h3", {}, `${plan.title} · 最近 ${recent.length} 晚`),
          ...recent.map((item) =>
            el(
              "div",
              { class: "sleep-history-row" },
              el("span", {}, item.sleep_date),
              el("span", {}, `${timePart(item.fell_asleep_at)} → ${timePart(item.woke_at)}`),
              el("strong", {}, durationText(item)),
              item.is_backfill ? el("em", {}, "补录") : el("span"),
            ),
          ),
        ),
      );
    }
  }

  return { main: board, aside: [summarySection("今晚", rows)], count: plans.length };
}
