import type { Data, SleepPlan, SleepRecord } from "./types.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { confirmDanger } from "./confirm-dialog.ts";

function recordFor(data: Data, plan: SleepPlan, sleepDate: string): SleepRecord | undefined {
  return data.sleep_records.find((record) => record.plan_id === plan.id && record.sleep_date === sleepDate);
}
function status(record: SleepRecord | undefined): "pending" | "sleeping" | "complete" {
  if (record?.fell_asleep_at && record.woke_at) return "complete";
  if (record?.fell_asleep_at) return "sleeping";
  return "pending";
}
function timePart(value: string | null | undefined): string { return value?.slice(11, 16) || "—"; }
function durationText(record: SleepRecord | undefined): string {
  if (!record?.fell_asleep_at || !record.woke_at) return "尚未完成";
  const start = new Date(record.fell_asleep_at.replace(" ", "T"));
  const end = new Date(record.woke_at.replace(" ", "T"));
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
  return Math.floor(minutes / 60) + " 小时 " + String(minutes % 60).padStart(2, "0") + " 分钟";
}

function openSleepPlanEditor(opts: RenderOpts, existing?: SleepPlan): void {
  const backdrop = el("div", { class: "habit-modal-backdrop" });
  const panel = el("section", { class: "habit-modal", role: "dialog", "aria-modal": "true" });
  const form = el("form", { class: "habit-form" });
  const title = el("input", { class: "habit-form-title", required: "true", maxlength: "120", placeholder: "例如：夜间作息" }) as HTMLInputElement;
  title.value = existing?.title || "";
  const bedtime = el("input", { type: "time", required: "true" }) as HTMLInputElement;
  bedtime.value = existing?.bedtime || "23:00";
  const wake = el("input", { type: "time", required: "true" }) as HTMLInputElement;
  wake.value = existing?.wake_time || "07:00";
  const bedReminder = el("input", { placeholder: "22:30" }) as HTMLInputElement;
  bedReminder.value = existing?.bedtime_reminders.join(", ") || "";
  const wakeReminder = el("input", { placeholder: "07:00" }) as HTMLInputElement;
  wakeReminder.value = existing?.wake_reminders.join(", ") || "";
  const close = () => { backdrop.remove(); panel.remove(); };
  const save = el("button", { type: "submit", class: "primary-btn" }, existing ? "保存作息" : "创建作息");
  const deleteButton = existing ? el("button", { type: "button", class: "habit-delete-button", onclick: () => {
    void confirmDanger("删除这个作息项目？", "作息项目及其全部睡眠记录都会被删除，操作不可恢复。").then((confirmed) => {
      if (!confirmed) return;
      void opts.onCall(["sleep", "delete", existing.id]).then((result) => { if (result.ok) close(); });
    });
  } }, "删除作息") : null;
  form.append(
    el("label", { class: "habit-field habit-field-wide" }, el("span", {}, "作息项目名称"), title),
    el("div", { class: "habit-form-grid" },
      el("label", { class: "habit-field" }, el("span", {}, "目标入睡"), bedtime),
      el("label", { class: "habit-field" }, el("span", {}, "目标起床"), wake),
      el("label", { class: "habit-field" }, el("span", {}, "入睡提醒"), bedReminder),
      el("label", { class: "habit-field" }, el("span", {}, "起床提醒"), wakeReminder),
    ),
    el("p", { class: "habit-checkin-context" }, "凌晨 06:00 前开始的睡眠，默认归入前一天晚上。"),
    el("div", { class: "habit-form-actions" }, deleteButton, el("button", { type: "button", class: "mini-btn", onclick: close }, "取消"), save),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const args = existing
      ? ["sleep", "edit", existing.id, "--title", title.value, "--bedtime", bedtime.value, "--wake", wake.value, "--remind-bedtime", bedReminder.value.replace(/\s/g, ""), "--remind-wake", wakeReminder.value.replace(/\s/g, "")]
      : ["sleep", "add", title.value, "--bedtime", bedtime.value, "--wake", wake.value, "--remind-bedtime", bedReminder.value.replace(/\s/g, ""), "--remind-wake", wakeReminder.value.replace(/\s/g, "")];
    save.disabled = true;
    void opts.onCall(args).then((result) => { if (result.ok) close(); else save.disabled = false; });
  });
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
  panel.append(el("div", { class: "habit-modal-heading" }, el("div", {}, el("span", { class: "settings-eyebrow" }, "ROUTINE"), el("h2", {}, existing ? "编辑作息" : "新建作息项目")), el("button", { type: "button", class: "cli-path-close", "aria-label": "关闭", onclick: close }, "×")), form);
  document.body.append(backdrop, panel);
  title.focus({ preventScroll: true });
}

function openSleepLog(opts: RenderOpts, plan: SleepPlan, sleepDate: string, existing?: SleepRecord): void {
  const backdrop = el("div", { class: "habit-modal-backdrop" });
  const panel = el("section", { class: "habit-modal", role: "dialog", "aria-modal": "true" });
  const form = el("form", { class: "habit-form" });
  const asleep = el("input", { type: "datetime-local", required: "true" }) as HTMLInputElement;
  const wake = el("input", { type: "datetime-local", required: "true" }) as HTMLInputElement;
  const note = el("textarea", { rows: "3", maxlength: "1000", placeholder: "可选备注，例如：今天睡得比较沉" }) as HTMLTextAreaElement;
  const toInput = (value: string | null | undefined) => value ? value.slice(0, 16) : "";
  asleep.value = toInput(existing?.fell_asleep_at) || sleepDate + "T" + plan.bedtime;
  wake.value = toInput(existing?.woke_at) || sleepDate + "T" + plan.wake_time;
  note.value = existing?.note || "";
  const close = () => { backdrop.remove(); panel.remove(); };
  const save = el("button", { type: "submit", class: "primary-btn" }, "保存作息记录");
  form.append(
    el("p", { class: "habit-checkin-context" }, plan.title + " · " + sleepDate + " 晚"),
    el("div", { class: "habit-form-grid" },
      el("label", { class: "habit-field" }, el("span", {}, "入睡时间"), asleep),
      el("label", { class: "habit-field" }, el("span", {}, "起床时间"), wake),
    ),
    el("label", { class: "habit-field habit-field-wide" }, el("span", {}, "备注"), note),
    el("div", { class: "habit-form-actions" }, el("button", { type: "button", class: "mini-btn", onclick: close }, "取消"), save),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save.disabled = true;
    void opts.onCall(["sleep", "log", plan.id, "--date", sleepDate, "--asleep", asleep.value, "--wake", wake.value, "--note", note.value]).then((result) => { if (result.ok) close(); else save.disabled = false; });
  });
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(); });
  panel.append(el("div", { class: "habit-modal-heading" }, el("div", {}, el("span", { class: "settings-eyebrow" }, "SLEEP LOG"), el("h2", {}, "补录作息")), el("button", { type: "button", class: "cli-path-close", "aria-label": "关闭", onclick: close }, "×")), form);
  document.body.append(backdrop, panel);
  asleep.focus({ preventScroll: true });
}

export function sleepDaySummary(data: Data, date: string): { planned: number; complete: number; progress: number } {
  const plans = data.sleep_plans.filter((plan) => !plan.archived);
  const complete = plans.filter((plan) => status(recordFor(data, plan, date)) === "complete").length;
  return { planned: plans.length, complete, progress: plans.length ? complete / plans.length : 0 };
}

export function renderSleep(data: Data, opts: RenderOpts, selectedDate: string): { element: HTMLElement; count: number; todayComplete: number; todayPlanned: number } {
  const plans = data.sleep_plans.filter((plan) => !plan.archived);
  const board = el("div", { class: "sleep-board" });
  if (!plans.length) {
    board.append(el("div", { class: "habits-empty" }, el("strong", {}, "还没有作息项目"), el("span", {}, "设置目标入睡和起床时间，开始记录每晚的作息。")), el("button", { type: "button", class: "primary-btn", onclick: () => openSleepPlanEditor(opts) }, "+ 新建作息项目"));
    return { element: board, count: 0, todayComplete: 0, todayPlanned: 0 };
  }
  const plan = plans[0];
  const record = recordFor(data, plan, selectedDate);
  const state = status(record);
  const action = state === "pending"
    ? el("button", { type: "button", class: "primary-btn", onclick: () => void opts.onCall(["sleep", "start", plan.id, "--date", selectedDate]) }, "开始睡眠")
    : state === "sleeping"
      ? el("button", { type: "button", class: "primary-btn", onclick: () => void opts.onCall(["sleep", "wake", plan.id, "--date", selectedDate]) }, "起床")
      : el("button", { type: "button", class: "mini-btn", onclick: () => openSleepLog(opts, plan, selectedDate, record) }, "编辑记录");
  const logButton = el("button", { type: "button", class: "mini-btn", onclick: () => openSleepLog(opts, plan, selectedDate, record) }, "补录作息");
  const recent = data.sleep_records.filter((item) => item.plan_id === plan.id).sort((a, b) => b.sleep_date.localeCompare(a.sleep_date)).slice(0, 7);
  board.append(
    el("section", { class: "sleep-current" },
      el("div", { class: "sleep-toolbar" }, el("button", { type: "button", class: "mini-btn", onclick: () => openSleepPlanEditor(opts, plan) }, "设置")),
      record && state === "complete" ? el("div", { class: "sleep-duration" }, durationText(record)) : null,
      record ? el("div", { class: "sleep-actual" }, el("strong", {}, timePart(record.fell_asleep_at) + " → " + timePart(record.woke_at)), record.note ? el("p", {}, record.note) : null) : null,
      el("div", { class: "sleep-state " + state }, el("span", { class: "sleep-state-dot" }), el("strong", {}, state === "complete" ? "已完成" : state === "sleeping" ? "已入睡" : "等待开始")),
      el("div", { class: "sleep-target-line" }, "目标 " + plan.bedtime + " → " + plan.wake_time),
      el("div", { class: "sleep-actions" }, action, logButton),
    ),
  );
  if (recent.length) board.append(el("section", { class: "sleep-history" }, ...recent.map((item) => el("div", { class: "sleep-history-row" }, el("span", {}, item.sleep_date), el("span", {}, timePart(item.fell_asleep_at) + " → " + timePart(item.woke_at)), el("strong", {}, durationText(item)), item.is_backfill ? el("em", {}, "补录") : null))));
  return { element: board, count: 1, todayComplete: state === "complete" ? 1 : 0, todayPlanned: 1 };
}
