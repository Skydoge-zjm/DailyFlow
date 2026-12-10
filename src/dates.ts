// 日期工具：全部按本地时区处理，日期串统一为 YYYY-MM-DD

export const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

export function fmtDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function todayStr(): string {
  return fmtDate(new Date());
}

export function parseDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

export function addDays(value: string, days: number): string {
  const date = parseDate(value);
  date.setDate(date.getDate() + days);
  return fmtDate(date);
}

/** from 到 value 相差的天数（value 晚于 from 为正） */
export function daysBetween(from: string, value: string): number {
  const start = parseDate(from);
  const end = parseDate(value);
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

export function daysUntil(value: string, from: string = todayStr()): number {
  return daysBetween(from, value);
}

export function weekdayOf(value: string): string {
  return WEEKDAYS[parseDate(value).getDay()];
}

/** 周一为一周之始 */
export function weekStart(value: string): string {
  const date = parseDate(value);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return fmtDate(date);
}

export function monthLabel(value: string): string {
  const date = parseDate(value);
  return `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

export function monthDay(value: string): string {
  const date = parseDate(value);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function shortDate(value: string): string {
  return value.slice(5);
}

/** 今天 / 明天 / 昨天 / 后天 / N 天后 / N 天前 */
export function relativeDay(value: string, today: string = todayStr()): string {
  const diff = daysBetween(today, value);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === -1) return "昨天";
  if (diff === 2) return "后天";
  return diff > 0 ? `${diff} 天后` : `${-diff} 天前`;
}

/** 截止任务的剩余天数说法 */
export function dueLabel(value: string, today: string = todayStr()): { text: string; urgent: boolean } {
  const diff = daysBetween(today, value);
  if (diff === 0) return { text: "今天截止", urgent: true };
  if (diff === 1) return { text: "明天截止", urgent: true };
  if (diff < 0) return { text: `逾期 ${-diff} 天`, urgent: true };
  return { text: `剩 ${diff} 天`, urgent: diff <= 3 };
}

/** 分钟数（HH:MM） */
export function minutesOf(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return (hour || 0) * 60 + (minute || 0);
}

export function timeOf(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

const WEEKDAY_TOKENS: Record<string, number> = {
  mon: 1, monday: 1, 周一: 1, 星期一: 1,
  tue: 2, tuesday: 2, 周二: 2, 星期二: 2,
  wed: 3, wednesday: 3, 周三: 3, 星期三: 3,
  thu: 4, thursday: 4, 周四: 4, 星期四: 4,
  fri: 5, friday: 5, 周五: 5, 星期五: 5,
  sat: 6, saturday: 6, 周六: 6, 星期六: 6,
  sun: 7, sunday: 7, 周日: 7, 星期日: 7, 星期天: 7,
};

/**
 * 把「明天」「+2」「周一」「2026-12-10」这类写法解析成日期串。
 * 规则与 CLI（src-tauri/src/timeparse.rs）保持一致：本周已过的周X 指向下周。
 */
export function resolveDateToken(token: string, today: string = todayStr()): string | undefined {
  const value = token.trim().toLowerCase();
  if (!value || value === "today" || value === "今" || value === "今天") return today;
  if (value === "tomorrow" || value === "tmr" || value === "明天" || value === "明日") return addDays(today, 1);
  if (value === "yesterday" || value === "昨天") return addDays(today, -1);
  if (value === "后天") return addDays(today, 2);
  if (/^[+-]\d+$/.test(value)) return addDays(today, Number(value));
  const weekday = WEEKDAY_TOKENS[value];
  if (weekday) {
    const current = parseDate(today).getDay() || 7;
    const delta = (weekday - current + 7) % 7 || 7;
    return addDays(today, delta);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? undefined : value;
  }
  return undefined;
}
