use super::*;
use crate::model::{
    Habit, HabitMetric, HabitMetricKind, HabitRecord, HabitRecordEntry, HabitRule, HabitSchedule,
};
use chrono::{Datelike, Duration, NaiveDate};

#[derive(Debug, Clone, Default)]
pub struct HabitAddInput {
    pub title: String,
    pub metric: String,
    pub target: String,
    pub unit: String,
    pub schedule: String,
    pub start: String,
    pub reminders: String,
    pub notes: String,
}

#[derive(Debug, Clone, Default)]
pub struct HabitEditPatchOwned {
    pub title: Option<String>,
    pub metric: Option<String>,
    pub target: Option<String>,
    pub unit: Option<String>,
    pub schedule: Option<String>,
    pub start: Option<String>,
    pub reminders: Option<String>,
    pub notes: Option<String>,
}

pub fn parse_schedule(value: &str) -> Result<HabitSchedule, String> {
    let raw = value.trim().to_ascii_lowercase();
    if raw.is_empty() || raw == "daily" {
        return Ok(HabitSchedule::Daily);
    }
    if let Some(number) = raw.strip_prefix("every:") {
        let interval = number
            .parse::<u32>()
            .map_err(|_| format!("无效周期: {value}"))?;
        if !(1..=36500).contains(&interval) {
            return Err("每 N 天的 N 必须在 1 到 36500 之间".into());
        }
        return Ok(HabitSchedule::EveryNDays { interval });
    }
    if let Some(days) = raw.strip_prefix("weekdays:") {
        let mut days = days
            .split(',')
            .map(|day| {
                day.trim()
                    .parse::<u8>()
                    .map_err(|_| format!("无效星期: {day}"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        days.sort_unstable();
        days.dedup();
        if days.is_empty() || days.iter().any(|day| !(1..=7).contains(day)) {
            return Err("指定星期必须是 1 到 7，且至少选择一天".into());
        }
        return Ok(HabitSchedule::Weekdays { days });
    }
    if let Some(day) = raw.strip_prefix("monthly:") {
        let day = day
            .parse::<u32>()
            .map_err(|_| format!("无效月日期: {value}"))?;
        if !(1..=31).contains(&day) {
            return Err("每月日期必须是 1 到 31".into());
        }
        return Ok(HabitSchedule::Monthly { day });
    }
    Err(format!(
        "无效周期: {value}（可选 daily、every:N、weekdays:1,3,5、monthly:31）"
    ))
}

fn parse_metric(kind: &str, target: &str, unit: &str) -> Result<HabitMetric, String> {
    let kind = HabitMetricKind::parse(kind)?;
    if kind == HabitMetricKind::Event {
        return Ok(HabitMetric {
            kind,
            target: 1.0,
            unit: String::new(),
        });
    }
    let target = target
        .trim()
        .parse::<f64>()
        .map_err(|_| "目标值必须是正数".to_string())?;
    if !target.is_finite() || !(0.000001..=1e12).contains(&target) {
        return Err("目标值必须在 0.000001 到 1000000000000 之间".into());
    }
    let unit = if kind == HabitMetricKind::Duration {
        "分钟"
    } else {
        unit.trim()
    };
    if unit.is_empty() || unit.chars().count() > 12 {
        return Err("单位不能为空，且不能超过 12 个字符".into());
    }
    Ok(HabitMetric {
        kind,
        target,
        unit: unit.to_string(),
    })
}

fn parse_reminders(value: &str) -> Result<Vec<String>, String> {
    let mut times = value
        .split(',')
        .map(str::trim)
        .filter(|v| !v.is_empty() && *v != "off")
        .map(parse_time)
        .collect::<Result<Vec<_>, _>>()?;
    times.sort();
    times.dedup();
    if times.len() > 24 {
        return Err("每天提醒不能超过 24 次".into());
    }
    Ok(times)
}

fn date_text(date: NaiveDate) -> String {
    date.format("%Y-%m-%d").to_string()
}

pub fn rule_for<'a>(habit: &'a Habit, date: &str) -> Option<&'a HabitRule> {
    habit
        .rules
        .iter()
        .rev()
        .find(|rule| rule.effective_from.as_str() <= date)
}

pub fn occurs_on(habit: &Habit, date: NaiveDate) -> bool {
    let text = date_text(date);
    let Some(rule) = rule_for(habit, &text) else {
        return false;
    };
    if !rule.active || text < rule.start_date {
        return false;
    }
    match &rule.schedule {
        HabitSchedule::Daily => true,
        HabitSchedule::EveryNDays { interval } => {
            if *interval == 0 {
                return false;
            }
            NaiveDate::parse_from_str(&rule.start_date, "%Y-%m-%d").is_ok_and(|start| {
                date.signed_duration_since(start).num_days() % i64::from(*interval) == 0
            })
        }
        HabitSchedule::Weekdays { days } => {
            days.contains(&(date.weekday().number_from_monday() as u8))
        }
        HabitSchedule::Monthly { day } => date.day() == *day,
    }
}

fn status(record: Option<&HabitRecord>) -> &'static str {
    match record {
        Some(record) if record.value >= record.metric.target => "complete",
        Some(record) if record.value > 0.0 => "partial",
        _ => "missed",
    }
}

fn find_record<'a>(records: &'a [HabitRecord], id: &str, date: &str) -> Option<&'a HabitRecord> {
    records
        .iter()
        .find(|r| r.habit_id == id && r.scheduled_date == date)
}

fn dates(from: NaiveDate, to: NaiveDate) -> impl Iterator<Item = NaiveDate> {
    std::iter::successors(Some(from), |date| date.succ_opt()).take_while(move |date| *date <= to)
}

fn summary(habit: &Habit, records: &[HabitRecord], today: NaiveDate) -> Value {
    let start = habit
        .rules
        .first()
        .and_then(|r| NaiveDate::parse_from_str(&r.effective_from, "%Y-%m-%d").ok())
        .unwrap_or(today);
    let planned: Vec<_> = dates(start, today)
        .filter(|date| occurs_on(habit, *date))
        .collect();
    let mut complete = 0;
    let mut partial = 0;
    let mut backfilled = 0;
    let mut normal_streak = 0;
    let mut inclusive_streak = 0;
    let mut normal_best = 0;
    let mut inclusive_best = 0;
    for date in &planned {
        let text = date_text(*date);
        let record = find_record(records, &habit.id, &text);
        let finished = status(record) == "complete";
        if finished {
            complete += 1;
            if record.is_some_and(|r| r.is_backfill) {
                backfilled += 1;
            }
        } else if status(record) == "partial" {
            partial += 1;
        }
        // An unfinished current day remains open until midnight.
        if *date == today && !finished {
            continue;
        }
        inclusive_streak = if finished { inclusive_streak + 1 } else { 0 };
        normal_streak = if finished && record.is_some_and(|r| !r.is_backfill) {
            normal_streak + 1
        } else {
            0
        };
        normal_best = normal_best.max(normal_streak);
        inclusive_best = inclusive_best.max(inclusive_streak);
    }
    json!({"planned":planned.len(), "complete":complete, "partial":partial, "backfilled":backfilled,
        "completion_rate": if planned.is_empty() { 0.0 } else { complete as f64 / planned.len() as f64 * 100.0 },
        "normal_streak":normal_streak,"inclusive_streak":inclusive_streak,
        "normal_best":normal_best,"inclusive_best":inclusive_best})
}

impl Ctx {
    pub fn habit_add(&self, input: HabitAddInput) -> CmdResult {
        let title = input.title.trim();
        if title.is_empty() || title.chars().count() > 120 {
            return Err("习惯名称必须是 1 到 120 个字符".into());
        }
        let start = if input.start.trim().is_empty() {
            chrono::Local::now().date_naive()
        } else {
            parse_date(&input.start)?
        };
        let schedule = parse_schedule(&input.schedule)?;
        let metric = parse_metric(
            if input.metric.is_empty() {
                "count"
            } else {
                &input.metric
            },
            &input.target,
            &input.unit,
        )?;
        let reminders = parse_reminders(&input.reminders)?;
        let habit = self.store.with_lock(2000, |data| {
            let habit = Habit {
                id: data.gen_unique_id("h"),
                title: title.to_string(),
                notes: input.notes.clone(),
                rules: vec![HabitRule {
                    effective_from: date_text(start),
                    start_date: date_text(start),
                    schedule,
                    metric,
                    active: true,
                }],
                reminders,
                archived: false,
                created_at: now_iso(),
                updated_at: now_iso(),
                reminder_deliveries: vec![],
            };
            data.habits.push(habit.clone());
            Ok(habit)
        })?;
        ok(json!(habit))
    }

    pub fn habit_list(&self, include_archived: bool) -> CmdResult {
        let data = self.load()?;
        let habits: Vec<_> = data
            .habits
            .iter()
            .filter(|habit| include_archived || !habit.archived)
            .collect();
        ok(json!({"count":habits.len(),"habits":habits}))
    }

    pub fn habit_today(&self, date: &str) -> CmdResult {
        let date = parse_date(date)?;
        let text = date_text(date);
        let data = self.load()?;
        let items:Vec<_> = data.habits.iter().filter(|habit| occurs_on(habit,date)).map(|habit| {
            let record = find_record(&data.habit_records,&habit.id,&text);
            json!({"habit":habit,"rule":rule_for(habit,&text),"record":record,"status":status(record)})
        }).collect();
        ok(json!({"date":text,"items":items}))
    }

    // value is the absolute total for this plan date; repeating the same request never adds twice.
    pub fn habit_check(&self, id: &str, date: &str, value: Option<f64>, note: &str) -> CmdResult {
        let date = parse_date(date)?;
        let today = chrono::Local::now().date_naive();
        if date > today {
            return Err("无效打卡日期：不能为未来日期打卡".into());
        }
        let text = date_text(date);
        let now = now_iso();
        let record = self.store.with_lock(2000, |data| {
            let habit = data.habit(id).ok_or_else(|| format!("习惯不存在: {id}"))?;
            if !occurs_on(habit, date) {
                return Err("无效打卡日期：当天没有计划".into());
            }
            let metric = rule_for(habit, &text)
                .ok_or_else(|| "无效计划".to_string())?
                .metric
                .clone();
            let value = match (metric.kind, value) {
                (HabitMetricKind::Event, None) => 1.0,
                (_, Some(value)) => value,
                (_, None) => return Err("缺少参数: --value，数量和时长习惯需要填写完成值".into()),
            };
            if !value.is_finite() || !(0.0..=1e12).contains(&value) {
                return Err("打卡值必须在 0 到 1000000000000 之间".into());
            }
            if metric.kind == HabitMetricKind::Event && value != 0.0 && value != 1.0 {
                return Err("事件型打卡值必须是 0 或 1".into());
            }
            let entry = HabitRecordEntry {
                value,
                recorded_at: now.clone(),
                is_backfill: date < today,
                note: note.to_string(),
            };
            if let Some(record) = data
                .habit_records
                .iter_mut()
                .find(|r| r.habit_id == id && r.scheduled_date == text)
            {
                let was_complete = record.value >= record.metric.target;
                record.value = value;
                record.recorded_at = now.clone();
                if value >= record.metric.target {
                    if !was_complete {
                        record.completed_at = Some(now.clone());
                        record.is_backfill = date < today;
                    }
                } else {
                    record.completed_at = None;
                    record.is_backfill = date < today;
                }
                record.entries.push(entry);
                Ok(record.clone())
            } else {
                let record = HabitRecord {
                    id: data.gen_unique_id("hr"),
                    habit_id: id.to_string(),
                    scheduled_date: text.clone(),
                    value,
                    metric: metric.clone(),
                    recorded_at: now.clone(),
                    completed_at: (value >= metric.target).then_some(now.clone()),
                    is_backfill: date < today,
                    entries: vec![entry],
                };
                data.habit_records.push(record.clone());
                Ok(record)
            }
        })?;
        ok(json!({"status":status(Some(&record)),"record":record}))
    }

    pub fn habit_uncheck(&self, id: &str, date: &str) -> CmdResult {
        let date = parse_date(date)?;
        let text = date_text(date);
        let removed = self.store.with_lock(2000, |data| {
            if data.habit(id).is_none() {
                return Err(format!("习惯不存在: {id}"));
            }
            let before = data.habit_records.len();
            data.habit_records
                .retain(|record| !(record.habit_id == id && record.scheduled_date == text));
            Ok(before != data.habit_records.len())
        })?;
        ok(json!({"removed": removed, "habit_id": id, "scheduled_date": text}))
    }

    pub fn habit_history(&self, id: &str, from: &str, to: &str) -> CmdResult {
        let data = self.load()?;
        let habit = data.habit(id).ok_or_else(|| format!("习惯不存在: {id}"))?;
        let today = chrono::Local::now().date_naive();
        let to = if to.is_empty() {
            today
        } else {
            parse_date(to)?
        };
        let from = if from.is_empty() {
            to.with_day(1).ok_or_else(|| "无效月份".to_string())?
        } else {
            parse_date(from)?
        };
        if to < from || to.signed_duration_since(from).num_days() > 36600 {
            return Err("无效历史范围：结束日不能早于开始日，且不能超过 100 年".into());
        }
        let items: Vec<_> = dates(from, to)
            .map(|date| {
                let text = date_text(date);
                let record = find_record(&data.habit_records, id, &text);
                let planned = occurs_on(habit, date);
                json!({"date":text,"planned":planned,"rule":rule_for(habit,&text),"record":record,
                "status":if !planned {"rest"} else if date>today {"future"} else {status(record)}})
            })
            .collect();
        ok(
            json!({"habit":habit,"from":date_text(from),"to":date_text(to),"items":items,"stats":summary(habit,&data.habit_records,today)}),
        )
    }

    pub fn habit_edit(&self, id: &str, patch: HabitEditPatchOwned) -> CmdResult {
        let today = chrono::Local::now().date_naive();
        let tomorrow = date_text(today + Duration::days(1));
        let habit = self.store.with_lock(2000, |data| {
            let habit = data
                .habit_mut(id)
                .ok_or_else(|| format!("习惯不存在: {id}"))?;
            let mut next = habit
                .rules
                .last()
                .ok_or_else(|| "无效习惯规则".to_string())?
                .clone();
            if let Some(title) = patch.title.as_deref() {
                if title.trim().is_empty() || title.chars().count() > 120 {
                    return Err("习惯名称必须是 1 到 120 个字符".into());
                }
                habit.title = title.trim().to_string();
            }
            if let Some(notes) = patch.notes {
                habit.notes = notes;
            }
            if let Some(reminders) = patch.reminders {
                habit.reminders = parse_reminders(&reminders)?;
            }
            let rule_changed = patch.metric.is_some()
                || patch.target.is_some()
                || patch.unit.is_some()
                || patch.schedule.is_some()
                || patch.start.is_some();
            if rule_changed {
                next.metric = parse_metric(
                    patch.metric.as_deref().unwrap_or(match next.metric.kind {
                        HabitMetricKind::Count => "count",
                        HabitMetricKind::Duration => "duration",
                        HabitMetricKind::Event => "event",
                    }),
                    patch
                        .target
                        .as_deref()
                        .unwrap_or(&next.metric.target.to_string()),
                    patch.unit.as_deref().unwrap_or(&next.metric.unit),
                )?;
                if let Some(schedule) = patch.schedule {
                    next.schedule = parse_schedule(&schedule)?;
                }
                if let Some(start) = patch.start {
                    next.start_date = date_text(parse_date(&start)?);
                }
                next.effective_from = tomorrow.clone();
                habit.rules.retain(|r| r.effective_from < tomorrow);
                habit.rules.push(next);
            }
            habit.updated_at = now_iso();
            Ok(habit.clone())
        })?;
        ok(json!(habit))
    }

    pub fn habit_archive(&self, id: &str, archived: bool) -> CmdResult {
        let tomorrow = date_text(chrono::Local::now().date_naive() + Duration::days(1));
        let habit = self.store.with_lock(2000, |data| {
            let habit = data
                .habit_mut(id)
                .ok_or_else(|| format!("习惯不存在: {id}"))?;
            if habit.archived != archived {
                let mut rule = habit
                    .rules
                    .last()
                    .ok_or_else(|| "无效习惯规则".to_string())?
                    .clone();
                rule.active = !archived;
                rule.effective_from = tomorrow.clone();
                habit.rules.retain(|r| r.effective_from < tomorrow);
                habit.rules.push(rule);
                habit.archived = archived;
                habit.updated_at = now_iso();
            }
            Ok(habit.clone())
        })?;
        ok(json!(habit))
    }

    pub fn habit_delete(&self, id: &str) -> CmdResult {
        let removed = self.store.with_lock(2000, |data| {
            let before = data.habits.len();
            data.habits.retain(|habit| habit.id != id);
            if before == data.habits.len() {
                return Err(format!("习惯不存在: {}", id));
            }
            data.habit_records.retain(|record| record.habit_id != id);
            Ok(true)
        })?;
        ok(json!({"deleted": removed, "habit_id": id}))
    }

    pub fn due_habit_reminders(&self) -> Result<Vec<HabitReminder>, String> {
        let now = chrono::Local::now();
        let date = now.date_naive();
        let text = date_text(date);
        let time = now.format("%H:%M").to_string();
        let data = self.load()?;
        let mut due = vec![];
        for habit in &data.habits {
            if habit.archived
                || !occurs_on(habit, date)
                || status(find_record(&data.habit_records, &habit.id, &text)) == "complete"
            {
                continue;
            }
            // After a restart, coalesce missed reminders to the latest due slot.
            if let Some(slot) = habit
                .reminders
                .iter()
                .rev()
                .find(|slot| slot.as_str() <= time.as_str())
            {
                let key = format!("{text}T{slot}");
                if !habit.reminder_deliveries.contains(&key) {
                    due.push(HabitReminder {
                        habit_id: habit.id.clone(),
                        title: habit.title.clone(),
                        date: text.clone(),
                        time: slot.clone(),
                    });
                }
            }
        }
        Ok(due)
    }

    pub fn mark_habit_reminded(&self, reminder: &HabitReminder) -> Result<(), String> {
        self.store.with_lock(2000, |data| {
            let habit = data
                .habit_mut(&reminder.habit_id)
                .ok_or_else(|| "习惯不存在".to_string())?;
            habit
                .reminder_deliveries
                .retain(|key| key.starts_with(&reminder.date));
            for time in &habit.reminders {
                if time <= &reminder.time {
                    let key = format!("{}T{}", reminder.date, time);
                    if !habit.reminder_deliveries.contains(&key) {
                        habit.reminder_deliveries.push(key);
                    }
                }
            }
            Ok(())
        })
    }
}

#[derive(Debug, Clone)]
pub struct HabitReminder {
    pub habit_id: String,
    pub title: String,
    pub date: String,
    pub time: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn habit(schedule: HabitSchedule) -> Habit {
        Habit {
            id: "h_test".into(),
            title: "测试".into(),
            notes: String::new(),
            rules: vec![HabitRule {
                effective_from: "2026-01-01".into(),
                start_date: "2026-01-01".into(),
                schedule,
                metric: HabitMetric {
                    kind: HabitMetricKind::Count,
                    target: 2.0,
                    unit: "次".into(),
                },
                active: true,
            }],
            reminders: vec![],
            archived: false,
            created_at: String::new(),
            updated_at: String::new(),
            reminder_deliveries: vec![],
        }
    }

    #[test]
    fn custom_cycles_and_short_months_follow_product_rules() {
        let every_two = habit(HabitSchedule::EveryNDays { interval: 2 });
        assert!(occurs_on(
            &every_two,
            NaiveDate::from_ymd_opt(2026, 1, 3).unwrap()
        ));
        assert!(!occurs_on(
            &every_two,
            NaiveDate::from_ymd_opt(2026, 1, 4).unwrap()
        ));

        let weekdays = habit(HabitSchedule::Weekdays {
            days: vec![1, 3, 5],
        });
        assert!(occurs_on(
            &weekdays,
            NaiveDate::from_ymd_opt(2026, 1, 5).unwrap()
        ));
        assert!(!occurs_on(
            &weekdays,
            NaiveDate::from_ymd_opt(2026, 1, 6).unwrap()
        ));

        let monthly = habit(HabitSchedule::Monthly { day: 31 });
        assert!(occurs_on(
            &monthly,
            NaiveDate::from_ymd_opt(2026, 1, 31).unwrap()
        ));
        assert!(!occurs_on(
            &monthly,
            NaiveDate::from_ymd_opt(2026, 2, 28).unwrap()
        ));
    }

    #[test]
    fn partial_values_are_visible_but_do_not_complete_a_streak() {
        let habit = habit(HabitSchedule::Daily);
        let record = HabitRecord {
            id: "hr_test".into(),
            habit_id: habit.id.clone(),
            scheduled_date: "2026-01-01".into(),
            value: 1.0,
            metric: habit.rules[0].metric.clone(),
            recorded_at: String::new(),
            completed_at: None,
            is_backfill: false,
            entries: vec![],
        };
        assert_eq!(status(Some(&record)), "partial");
        assert_eq!(status(None), "missed");
        let event = parse_metric("event", "", "").unwrap();
        assert_eq!(event.kind, HabitMetricKind::Event);
        assert_eq!(event.target, 1.0);
        assert!(event.unit.is_empty());
    }
}
