// 自然语言快速添加：「明天 9:30 团队周会」→ { date: "明天", start: "9:30", title: "团队周会" }
// 日期与时间交给 CLI 解析（src-tauri/src/timeparse.rs），这里只负责切分。

export interface ParsedQuickAdd {
  title: string;
  date?: string;
  start?: string;
}

const DATE_TOKEN =
  /^(后天|明天|明日|今天|昨天|today|tomorrow|tmr|yesterday|[+-]\d+|周[一二三四五六日天]|星期[一二三四五六日天]|mon|monday|tue|tuesday|wed|wednesday|thu|thursday|fri|friday|sat|saturday|sun|sunday|\d{4}-\d{2}-\d{2})(?=\s|$|(?=(?:上午|下午|晚上)?\d)|(?=[\u3400-\u9fff]))/iu;

export function parseQuickAdd(input: string): ParsedQuickAdd {
  const raw = input.trim();
  let text = raw;
  let date: string | undefined;
  const dateMatch = raw.match(DATE_TOKEN);
  if (dateMatch) {
    date = dateMatch[1] === "后天" ? "+2" : dateMatch[1];
    text = raw.slice(dateMatch[0].length).trimStart();
  }

  const timeMatch = text.replace(/：/g, ":").match(/^(上午|下午|晚上)?\s*(\d{1,2}:\d{1,2}|\d{3,4}|\d{1,2}点(?:半|一刻|\d{1,2})?|\d{1,2})(.*)$/);
  if (timeMatch) {
    const token = timeMatch[2];
    const rest = timeMatch[3];
    const hasSeparator = /^\s+/.test(rest);
    const compactTime = token.includes(":") || /^\d{3,4}$/.test(token) || token.includes("点");
    // 纯数字必须紧跟时间格式（930 / 9:30 / 9点）才算时间，"3 个想法" 这种不会误判
    if (rest.trim() && (hasSeparator || compactTime)) {
      let time = token.replace(/点半/, ":30").replace(/点一刻/, ":15").replace(/点/, ":");
      if (time.endsWith(":")) time += "00";
      return { title: rest.trim(), date, start: `${timeMatch[1] || ""}${time}` };
    }
  }

  return { title: text, date };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * 把「下午3点」「930」「9:30」规范成 HH:MM，规则与 CLI 的 parse_time 一致。
 * 只用于在界面上回填时间输入框；真正落库时仍然把原文交给 CLI 解析。
 */
export function normalizeTime(value: string): string | undefined {
  let text = value
    .trim()
    .replace(/：/g, ":")
    .replace(/点半/, ":30")
    .replace(/点一刻/, ":15")
    .replace(/点/, ":")
    .replace(/:$/, "");
  let afternoon = false;
  if (/^(下午|晚上)/.test(text)) {
    afternoon = true;
    text = text.replace(/^(下午|晚上)\s*/, "");
  } else if (/^上午/.test(text)) {
    text = text.replace(/^上午\s*/, "");
  }
  const parts = text.split(":");
  if (parts.length > 2 || parts.some((part) => !/^\d+$/.test(part))) return undefined;
  let hour: number;
  let minute: number;
  if (parts.length === 1) {
    const digits = parts[0];
    if (digits.length <= 2) {
      hour = Number(digits);
      minute = 0;
    } else if (digits.length <= 4) {
      hour = Number(digits.slice(0, -2));
      minute = Number(digits.slice(-2));
    } else {
      return undefined;
    }
  } else {
    hour = Number(parts[0]);
    minute = parts[1] ? Number(parts[1]) : 0;
  }
  if (afternoon && hour < 12) hour += 12;
  if (hour > 23 || minute > 59) return undefined;
  return `${pad(hour)}:${pad(minute)}`;
}
