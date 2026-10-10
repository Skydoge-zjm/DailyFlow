export type Priority = "low" | "normal" | "high";
export type TaskKind = "normal" | "deadline" | "goal";
export type RepeatRule = "none" | "daily" | "weekly" | "monthly";
export type Quadrant = "q1" | "q2" | "q3" | "q4";

export type HabitMetricKind = "count" | "duration" | "event";
export type HabitSchedule =
  | { kind: "daily" }
  | { kind: "every_n_days"; interval: number }
  | { kind: "weekdays"; days: number[] }
  | { kind: "monthly"; day: number };

export interface HabitMetric {
  kind: HabitMetricKind;
  target: number;
  unit: string;
}

export interface HabitRule {
  effective_from: string;
  start_date: string;
  schedule: HabitSchedule;
  metric: HabitMetric;
  active: boolean;
}

export interface Habit {
  id: string;
  title: string;
  notes: string;
  rules: HabitRule[];
  reminders: string[];
  archived: boolean;
  created_at: string;
  updated_at: string;
  reminder_deliveries?: string[];
}

export interface HabitRecordEntry {
  value: number;
  recorded_at: string;
  is_backfill: boolean;
  note: string;
}

export interface HabitRecord {
  id: string;
  habit_id: string;
  scheduled_date: string;
  value: number;
  metric: HabitMetric;
  recorded_at: string;
  completed_at: string | null;
  is_backfill: boolean;
  entries: HabitRecordEntry[];
}

export interface SleepPlan {
  id: string;
  title: string;
  bedtime: string;
  wake_time: string;
  rollover_hour: number;
  bedtime_reminders: string[];
  wake_reminders: string[];
  archived: boolean;
  created_at: string;
  updated_at: string;
  reminder_deliveries?: string[];
}

export interface SleepRecord {
  id: string;
  plan_id: string;
  sleep_date: string;
  fell_asleep_at: string | null;
  woke_at: string | null;
  note: string;
  is_backfill: boolean;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  project_id?: string | null;
  parent_id?: string | null;
  title: string;
  notes: string;
  date: string; // normal=归属日; deadline=截止日; goal=可选目标日(""=无)
  start: string | null;
  end: string | null;
  done: boolean;
  priority: Priority;
  kind: TaskKind;
  quadrant: Quadrant;
  repeat: RepeatRule;
  repeat_day?: number | null;
  repeat_parent_id?: string | null;
  remind_at?: string | null;
  reminded_at?: string | null;
  tags: string[];
  created_at: string;
  completed_at: string | null;
}

export interface Note {
  id: string;
  title: string;
  body: string;
  color: string;
  x: number;
  y: number;
  monitor?: string;
  w: number;
  h: number;
  pinned: boolean;
  visible: boolean;
  created_at: string;
  updated_at: string;
}

export interface Settings {
  theme: "dark" | "light" | "auto";
  theme_preset: string; // 主题 preset 名，见 themes.ts PRESETS
  theme_overrides: Record<string, string>; // CSS 变量覆盖
  sticky_opacity: number;
  autostart: boolean;
  widget_visible: boolean;
  widget_pinned: boolean;
  widget_policy: "always" | "last_state" | "manual";
  onboarding_completed: boolean;
  widget_x: number;
  widget_y: number;
  widget_w: number;
  widget_h: number;
  widget_monitor: string;
}

export interface Data {
  version: number;
  tasks: Task[];
  projects: Project[];
  notes: Note[];
  settings: Settings;
  habits: Habit[];
  habit_records: HabitRecord[];
  sleep_plans: SleepPlan[];
  sleep_records: SleepRecord[];
}

export interface SyncStatus {
  state: "synced" | "retrying";
  attempt: number;
  message?: string;
  code?: string;
}

export interface CommandResult {
  ok: boolean;
  data?: unknown;
  code?: string;
  error?: string;
}
