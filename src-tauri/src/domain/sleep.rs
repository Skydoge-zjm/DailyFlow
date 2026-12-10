use super::*;
use crate::model::{SleepPlan, SleepRecord};
use chrono::{Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use serde_json::json;

#[derive(Debug, Clone, Default)]
pub struct SleepAddInput {
    pub title: String,
    pub bedtime: String,
    pub wake_time: String,
    pub bedtime_reminders: String,
    pub wake_reminders: String,
}

#[derive(Debug, Clone, Default)]
pub struct SleepEditPatchOwned {
    pub title: Option<String>,
    pub bedtime: Option<String>,
    pub wake_time: Option<String>,
    pub bedtime_reminders: Option<String>,
    pub wake_reminders: Option<String>,
}

fn parse_datetime(value: &str) -> Result<String, String> {
    let value = value.trim().replace(' ', "T");
    for format in ["%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"] {
        if let Ok(value) = NaiveDateTime::parse_from_str(&value, format) {
            return Ok(value.format("%Y-%m-%dT%H:%M:%S").to_string());
        }
    }
    Err(format!("无效睡眠时间: {}（需要 YYYY-MM-DDTHH:MM）", value))
}

fn parse_reminders(value: &str) -> Result<Vec<String>, String> {
    let mut values = value
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != "off")
        .map(parse_time)
        .collect::<Result<Vec<_>, _>>()?;
    values.sort();
    values.dedup();
    Ok(values)
}

fn validate_clock(value: &str) -> Result<String, String> {
    parse_time(value).map_err(|error| format!("无效作息时间: {}", error))
}

fn date_text(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

fn default_sleep_date(plan: &SleepPlan) -> NaiveDate {
    let now = Local::now();
    if now.hour() < plan.rollover_hour as u32 {
        now.date_naive() - Duration::days(1)
    } else {
        now.date_naive()
    }
}

fn record<'a>(
    records: &'a [SleepRecord],
    plan_id: &str,
    sleep_date: &str,
) -> Option<&'a SleepRecord> {
    records
        .iter()
        .find(|record| record.plan_id == plan_id && record.sleep_date == sleep_date)
}

fn record_status(record: Option<&SleepRecord>) -> &'static str {
    match record {
        Some(record) if record.fell_asleep_at.is_some() && record.woke_at.is_some() => "complete",
        Some(record) if record.fell_asleep_at.is_some() => "sleeping",
        _ => "pending",
    }
}

fn duration_minutes(record: &SleepRecord) -> Option<i64> {
    let asleep = record
        .fell_asleep_at
        .as_deref()?
        .parse::<NaiveDateTime>()
        .ok()?;
    let woke = record.woke_at.as_deref()?.parse::<NaiveDateTime>().ok()?;
    Some(woke.signed_duration_since(asleep).num_minutes())
}

fn record_json(record: Option<&SleepRecord>) -> serde_json::Value {
    json!({
        "status": record_status(record),
        "record": record,
        "duration_minutes": record.and_then(duration_minutes),
    })
}

fn reminder_due(now: NaiveDateTime, date: NaiveDate, time: &str) -> bool {
    time.parse::<NaiveTime>()
        .ok()
        .map(|time| NaiveDateTime::new(date, time) <= now)
        .unwrap_or(false)
}

impl Ctx {
    pub fn sleep_add(&self, input: SleepAddInput) -> CmdResult {
        if input.title.trim().is_empty() {
            return Err("作息项目名称不能为空".into());
        }
        let bedtime = validate_clock(&input.bedtime)?;
        let wake_time = validate_clock(&input.wake_time)?;
        let bedtime_reminders = parse_reminders(&input.bedtime_reminders)?;
        let wake_reminders = parse_reminders(&input.wake_reminders)?;
        let plan = self.store.with_lock(2000, |data| {
            let plan = SleepPlan {
                id: data.gen_unique_id("sp"),
                title: input.title.trim().to_string(),
                bedtime,
                wake_time,
                rollover_hour: 6,
                bedtime_reminders,
                wake_reminders,
                archived: false,
                created_at: now_iso(),
                updated_at: now_iso(),
                reminder_deliveries: Vec::new(),
            };
            data.sleep_plans.push(plan.clone());
            Ok(plan)
        })?;
        ok(json!(plan))
    }

    pub fn sleep_list(&self, include_archived: bool) -> CmdResult {
        let data = self.load()?;
        let plans: Vec<_> = data
            .sleep_plans
            .iter()
            .filter(|plan| include_archived || !plan.archived)
            .collect();
        ok(json!({"count": plans.len(), "plans": plans}))
    }

    pub fn sleep_today(&self, date: &str) -> CmdResult {
        let date = parse_date(if date.trim().is_empty() {
            "today"
        } else {
            date
        })?;
        let date = date_text(date);
        let data = self.load()?;
        let items: Vec<_> = data.sleep_plans.iter().filter(|plan| !plan.archived).map(|plan| {
            json!({"plan": plan, "sleep_date": date, "details": record_json(record(&data.sleep_records, &plan.id, &date))})
        }).collect();
        ok(json!({"date": date, "items": items}))
    }

    pub fn sleep_start(&self, id: &str, date: &str) -> CmdResult {
        let data = self.load()?;
        let plan = data
            .sleep_plan(id)
            .ok_or_else(|| format!("作息项目不存在: {}", id))?
            .clone();
        let sleep_date = if date.trim().is_empty() {
            default_sleep_date(&plan)
        } else {
            parse_date(date)?
        };
        let is_backfill = !date.trim().is_empty() && sleep_date < Local::now().date_naive();
        let today = Local::now().date_naive();
        if sleep_date > today {
            return Err("无效作息日期：不能记录未来日期".into());
        }
        let sleep_date = date_text(sleep_date);
        let now = now_iso();
        let record = self.store.with_lock(2000, |data| {
            if data.sleep_plan(id).is_none() {
                return Err(format!("作息项目不存在: {}", id));
            }
            let record = data
                .sleep_records
                .iter_mut()
                .find(|record| record.plan_id == id && record.sleep_date == sleep_date);
            if let Some(record) = record {
                if record.woke_at.is_some() {
                    return Err("这一天已经有完整作息记录".into());
                }
                // Repeated start requests must not move the original bedtime.
                Ok(record.clone())
            } else {
                let record = SleepRecord {
                    id: data.gen_unique_id("sr"),
                    plan_id: id.to_string(),
                    sleep_date: sleep_date.clone(),
                    fell_asleep_at: Some(now.clone()),
                    woke_at: None,
                    note: String::new(),
                    is_backfill,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                };
                data.sleep_records.push(record.clone());
                Ok(record)
            }
        })?;
        ok(json!({"sleep_date": sleep_date, "details": record_json(Some(&record))}))
    }

    pub fn sleep_wake(&self, id: &str, date: &str) -> CmdResult {
        let today = Local::now().date_naive();
        let data = self.load()?;
        let plan = data
            .sleep_plan(id)
            .ok_or_else(|| format!("作息项目不存在: {}", id))?
            .clone();
        let target_date = if date.trim().is_empty() {
            [today, today - Duration::days(1)]
                .into_iter()
                .find(|date| {
                    record(&data.sleep_records, id, &date_text(*date)).is_some_and(|record| {
                        record.fell_asleep_at.is_some() && record.woke_at.is_none()
                    })
                })
                .unwrap_or_else(|| default_sleep_date(&plan))
        } else {
            parse_date(date)?
        };
        if target_date > today {
            return Err("无效作息日期：不能记录未来日期".into());
        }
        let sleep_date = date_text(target_date);
        let now = now_iso();
        let record = self.store.with_lock(2000, |data| {
            if data.sleep_plan(id).is_none() {
                return Err(format!("作息项目不存在: {}", id));
            }
            let record = data
                .sleep_records
                .iter_mut()
                .find(|record| record.plan_id == id && record.sleep_date == sleep_date)
                .ok_or_else(|| "找不到待起床的睡眠记录".to_string())?;
            if record.fell_asleep_at.is_none() {
                return Err("这一天还没有入睡记录".into());
            }
            if record.woke_at.is_some() {
                return Err("这一天已经完成起床记录".into());
            }
            record.woke_at = Some(now.clone());
            record.updated_at = now.clone();
            Ok(record.clone())
        })?;
        ok(json!({"sleep_date": sleep_date, "details": record_json(Some(&record))}))
    }

    pub fn sleep_log(
        &self,
        id: &str,
        date: &str,
        asleep: &str,
        wake: &str,
        note: &str,
    ) -> CmdResult {
        let sleep_date = date_text(parse_date(date)?);
        if sleep_date > date_text(Local::now().date_naive()) {
            return Err("无效作息日期：不能记录未来日期".into());
        }
        let asleep = parse_datetime(asleep)?;
        let wake = parse_datetime(wake)?;
        let asleep_value = asleep
            .parse::<NaiveDateTime>()
            .map_err(|_| "无效入睡时间".to_string())?;
        let wake_value = wake
            .parse::<NaiveDateTime>()
            .map_err(|_| "无效起床时间".to_string())?;
        let sleep_date_value = NaiveDate::parse_from_str(&sleep_date, "%Y-%m-%d")
            .map_err(|_| "无效作息日期".to_string())?;
        let now_value = Local::now().naive_local();
        if asleep_value > now_value || wake_value > now_value {
            return Err("无效睡眠时间：不能记录未来时间".into());
        }
        if wake_value <= asleep_value {
            return Err("起床时间必须晚于入睡时间".into());
        }
        let next_date = sleep_date_value + Duration::days(1);
        if asleep_value.date() != sleep_date_value && asleep_value.date() != next_date {
            return Err("入睡时间与作息日期不匹配".into());
        }
        if wake_value.signed_duration_since(asleep_value) > Duration::hours(36) {
            return Err("睡眠时长不能超过 36 小时".into());
        }
        let now = now_iso();
        let record = self.store.with_lock(2000, |data| {
            if data.sleep_plan(id).is_none() {
                return Err(format!("作息项目不存在: {}", id));
            }
            let record = data
                .sleep_records
                .iter_mut()
                .find(|record| record.plan_id == id && record.sleep_date == sleep_date);
            if let Some(record) = record {
                record.fell_asleep_at = Some(asleep.clone());
                record.woke_at = Some(wake.clone());
                record.note = note.trim().to_string();
                record.is_backfill = true;
                record.updated_at = now.clone();
                Ok(record.clone())
            } else {
                let record = SleepRecord {
                    id: data.gen_unique_id("sr"),
                    plan_id: id.to_string(),
                    sleep_date: sleep_date.clone(),
                    fell_asleep_at: Some(asleep),
                    woke_at: Some(wake),
                    note: note.trim().to_string(),
                    is_backfill: true,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                };
                data.sleep_records.push(record.clone());
                Ok(record)
            }
        })?;
        ok(json!({"sleep_date": sleep_date, "details": record_json(Some(&record))}))
    }

    pub fn sleep_history(&self, id: &str, from: &str, to: &str) -> CmdResult {
        let data = self.load()?;
        let plan = data
            .sleep_plan(id)
            .ok_or_else(|| format!("作息项目不存在: {}", id))?;
        let end = if to.trim().is_empty() {
            Local::now().date_naive()
        } else {
            parse_date(to)?
        };
        let start = if from.trim().is_empty() {
            end - Duration::days(29)
        } else {
            parse_date(from)?
        };
        let span = end.signed_duration_since(start).num_days();
        if !(0..=36_600).contains(&span) {
            return Err("无效历史范围：结束日不能早于开始日，且不能超过 100 年".into());
        }
        let mut items = Vec::new();
        let mut cursor = start;
        while cursor <= end {
            let date = date_text(cursor);
            items.push(
                json!({"sleep_date": date, "details": record_json(record(&data.sleep_records, id, &date))}),
            );
            cursor += Duration::days(1);
        }
        ok(json!({"plan": plan, "from": date_text(start), "to": date_text(end), "items": items}))
    }

    pub fn sleep_edit(&self, id: &str, patch: SleepEditPatchOwned) -> CmdResult {
        let plan = self.store.with_lock(2000, |data| {
            let plan = data
                .sleep_plan_mut(id)
                .ok_or_else(|| format!("作息项目不存在: {}", id))?;
            let mut reminders_changed = false;
            if let Some(title) = patch.title.filter(|value| !value.trim().is_empty()) {
                plan.title = title.trim().to_string();
            }
            if let Some(value) = patch.bedtime {
                plan.bedtime = validate_clock(&value)?;
            }
            if let Some(value) = patch.wake_time {
                plan.wake_time = validate_clock(&value)?;
            }
            if let Some(value) = patch.bedtime_reminders {
                let reminders = parse_reminders(&value)?;
                reminders_changed |= reminders != plan.bedtime_reminders;
                plan.bedtime_reminders = reminders;
            }
            if let Some(value) = patch.wake_reminders {
                let reminders = parse_reminders(&value)?;
                reminders_changed |= reminders != plan.wake_reminders;
                plan.wake_reminders = reminders;
            }
            if reminders_changed {
                plan.reminder_deliveries.clear();
            }
            plan.updated_at = now_iso();
            Ok(plan.clone())
        })?;
        ok(json!(plan))
    }

    pub fn sleep_archive(&self, id: &str, archived: bool) -> CmdResult {
        let plan = self.store.with_lock(2000, |data| {
            let plan = data
                .sleep_plan_mut(id)
                .ok_or_else(|| format!("作息项目不存在: {}", id))?;
            plan.archived = archived;
            plan.updated_at = now_iso();
            Ok(plan.clone())
        })?;
        ok(json!(plan))
    }

    pub fn sleep_delete(&self, id: &str) -> CmdResult {
        let removed = self.store.with_lock(2000, |data| {
            let before = data.sleep_plans.len();
            data.sleep_plans.retain(|plan| plan.id != id);
            if before == data.sleep_plans.len() {
                return Err(format!("作息项目不存在: {}", id));
            }
            data.sleep_records.retain(|record| record.plan_id != id);
            Ok(true)
        })?;
        ok(json!({"deleted": removed, "plan_id": id}))
    }

    pub fn due_sleep_reminders(&self) -> Result<Vec<SleepReminder>, String> {
        let now = Local::now();
        let date = now.date_naive();
        let now_value = now.naive_local();
        let data = self.load()?;
        let mut due = Vec::new();
        for plan in data.sleep_plans.iter().filter(|plan| !plan.archived) {
            let sleep_date = if now.hour() < plan.rollover_hour as u32 {
                date - Duration::days(1)
            } else {
                date
            };
            let sleep_date_text = date_text(sleep_date);
            let current_record = record(&data.sleep_records, &plan.id, &sleep_date_text);
            if record_status(current_record) != "complete" {
                if let Some(reminder) = plan
                    .bedtime_reminders
                    .iter()
                    .rev()
                    .find(|reminder| reminder_due(now_value, sleep_date, reminder))
                {
                    let key = format!("bedtime|{}|{}", sleep_date_text, reminder);
                    if !plan.reminder_deliveries.contains(&key) {
                        due.push(SleepReminder {
                            plan_id: plan.id.clone(),
                            title: plan.title.clone(),
                            kind: "bedtime".into(),
                            sleep_date: sleep_date_text.clone(),
                            time: reminder.clone(),
                        });
                    }
                }
            }
            let wake_date = date - Duration::days(1);
            let wake_date_text = date_text(wake_date);
            if let Some(record) = record(&data.sleep_records, &plan.id, &wake_date_text) {
                if record.fell_asleep_at.is_some() && record.woke_at.is_none() {
                    if let Some(reminder) = plan
                        .wake_reminders
                        .iter()
                        .rev()
                        .find(|reminder| reminder_due(now_value, wake_date, reminder))
                    {
                        let key = format!("wake|{}|{}", wake_date_text, reminder);
                        if !plan.reminder_deliveries.contains(&key) {
                            due.push(SleepReminder {
                                plan_id: plan.id.clone(),
                                title: plan.title.clone(),
                                kind: "wake".into(),
                                sleep_date: wake_date_text,
                                time: reminder.clone(),
                            });
                        }
                    }
                }
            }
        }
        Ok(due)
    }

    pub fn mark_sleep_reminded(&self, reminder: &SleepReminder) -> Result<(), String> {
        self.store.with_lock(2000, |data| {
            let plan = data
                .sleep_plan_mut(&reminder.plan_id)
                .ok_or_else(|| "作息项目不存在".to_string())?;
            let key = format!(
                "{}|{}|{}",
                reminder.kind, reminder.sleep_date, reminder.time
            );
            if !plan.reminder_deliveries.contains(&key) {
                plan.reminder_deliveries.push(key);
                const MAX_REMINDER_DELIVERIES: usize = 256;
                if plan.reminder_deliveries.len() > MAX_REMINDER_DELIVERIES {
                    let excess = plan.reminder_deliveries.len() - MAX_REMINDER_DELIVERIES;
                    plan.reminder_deliveries.drain(..excess);
                }
            }
            Ok(())
        })
    }
}

#[derive(Debug, Clone)]
pub struct SleepReminder {
    pub plan_id: String,
    pub title: String,
    pub kind: String,
    pub sleep_date: String,
    pub time: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "dailyflow-sleep-{}-{}-{}",
            label,
            std::process::id(),
            nonce
        ))
    }

    #[test]
    fn cross_midnight_sleep_duration_is_calculated_from_actual_datetimes() {
        let record = SleepRecord {
            id: "sr_test".into(),
            plan_id: "sp_test".into(),
            sleep_date: "2026-10-10".into(),
            fell_asleep_at: Some("2026-10-11T00:30:00".into()),
            woke_at: Some("2026-10-11T08:00:00".into()),
            note: String::new(),
            is_backfill: true,
            created_at: String::new(),
            updated_at: String::new(),
        };
        assert_eq!(duration_minutes(&record), Some(450));
        assert_eq!(record_status(Some(&record)), "complete");
    }

    #[test]
    fn bedtime_reminder_uses_sleep_date_across_midnight() {
        let now =
            NaiveDateTime::parse_from_str("2026-10-14T01:00:00", "%Y-%m-%dT%H:%M:%S").unwrap();
        let sleep_date = NaiveDate::from_ymd_opt(2026, 10, 13).unwrap();
        assert!(reminder_due(now, sleep_date, "22:00"));
        assert!(!reminder_due(
            now,
            NaiveDate::from_ymd_opt(2026, 10, 14).unwrap(),
            "22:00"
        ));
    }

    #[test]
    fn sleep_records_reject_future_dates() {
        let dir = temp_dir("future");
        let ctx = Ctx {
            store: crate::store::Store::new(dir.clone()),
        };
        let added = ctx
            .sleep_add(SleepAddInput {
                title: "夜间作息".into(),
                bedtime: "23:00".into(),
                wake_time: "07:00".into(),
                ..SleepAddInput::default()
            })
            .unwrap();
        let id = added["data"]["id"].as_str().unwrap();
        let future = (Local::now().date_naive() + Duration::days(1))
            .format("%Y-%m-%d")
            .to_string();
        assert!(ctx.sleep_start(id, &future).is_err());
        assert!(ctx
            .sleep_log(
                id,
                &future,
                &format!("{}T23:00", future),
                &format!("{}T07:00", future),
                "",
            )
            .is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn repeated_start_and_wake_do_not_overwrite_actual_times() {
        let dir = temp_dir("idempotent");
        let ctx = Ctx {
            store: crate::store::Store::new(dir.clone()),
        };
        let added = ctx
            .sleep_add(SleepAddInput {
                title: "夜间作息".into(),
                bedtime: "23:00".into(),
                wake_time: "07:00".into(),
                ..SleepAddInput::default()
            })
            .unwrap();
        let id = added["data"]["id"].as_str().unwrap();
        let date = Local::now().date_naive().format("%Y-%m-%d").to_string();
        let first = ctx.sleep_start(id, &date).unwrap();
        let first_asleep = first["data"]["details"]["record"]["fell_asleep_at"]
            .as_str()
            .unwrap()
            .to_string();
        let second = ctx.sleep_start(id, &date).unwrap();
        assert_eq!(
            second["data"]["details"]["record"]["fell_asleep_at"],
            first_asleep
        );
        let first_wake = ctx.sleep_wake(id, &date).unwrap();
        let wake_at = first_wake["data"]["details"]["record"]["woke_at"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(ctx.sleep_wake(id, &date).is_err());
        assert_eq!(
            ctx.store
                .load()
                .unwrap()
                .sleep_records
                .iter()
                .find(|record| record.plan_id == id && record.sleep_date == date)
                .and_then(|record| record.woke_at.as_deref()),
            Some(wake_at.as_str())
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
