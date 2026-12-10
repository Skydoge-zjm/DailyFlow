/* ============================================================
   DailyFlow 主题系统
   - preset = 完整 CSS（每主题一份，vite ?raw 注入 <style>）
   - data.settings.theme_preset 选择 preset；classic = index.html 里的 styles.css
   - data.settings.theme_overrides 覆盖任意 CSS 变量（用户自定义，最后叠加）
   ============================================================ */

import refinedMinimalCss from "./themes/refined-minimal.css?raw";
import glassmorphismCss from "./themes/glassmorphism.css?raw";
import warmJournalCss from "./themes/warm-journal.css?raw";

export interface ThemeOverrides {
  [cssVar: string]: string;
}

/** CSS 变量清单（用户在自定义面板里能改的全部） */
export const THEME_VARS: Array<{ key: string; label: string; kind: "color" | "number" | "text"; def?: string }> = [
  { key: "--bg", label: "页面底色", kind: "color" },
  { key: "--bg-soft", label: "次级底色", kind: "color" },
  { key: "--card", label: "卡片底色", kind: "color" },
  { key: "--card-hover", label: "卡片悬停", kind: "color" },
  { key: "--border", label: "边框", kind: "color" },
  { key: "--border-soft", label: "细边框", kind: "color" },
  { key: "--text", label: "正文文字", kind: "color" },
  { key: "--text-dim", label: "次要文字", kind: "color" },
  { key: "--text-faint", label: "弱化文字", kind: "color" },
  { key: "--accent", label: "强调色", kind: "color" },
  { key: "--accent-soft", label: "强调色淡底", kind: "color" },
  { key: "--teal", label: "时间青", kind: "color" },
  { key: "--red", label: "警示红", kind: "color" },
  { key: "--green", label: "完成绿", kind: "color" },
  { key: "--blue", label: "蓝色", kind: "color" },
  { key: "--pri-high", label: "高优先级", kind: "color" },
  { key: "--pri-normal", label: "普通优先级", kind: "color" },
  { key: "--pri-low", label: "低优先级", kind: "color" },
  { key: "--radius", label: "圆角(px)", kind: "number" },
  { key: "--radius-lg", label: "大圆角(px)", kind: "number" },
  { key: "--font", label: "字体栈", kind: "text" },
];

/** 主题名 → 完整 CSS。classic（classic-dark/classic-light）用 index.html 静态引入的 styles.css */
const PRESET_CSS: Record<string, string> = {
  "refined-minimal": refinedMinimalCss,
  "glassmorphism": glassmorphismCss,
  "warm-journal": warmJournalCss,
};

export function sanitizeThemeOverrides(overrides: ThemeOverrides | undefined): ThemeOverrides {
  const safe: ThemeOverrides = {};
  for (const [key, value] of Object.entries(overrides || {})) {
    const meta = THEME_VARS.find((variable) => variable.key === key);
    if (!meta || typeof value !== "string" || value.length > 256 || /[;{}\\]/.test(value)) continue;
    if (meta.kind === "color") {
      const color = value.trim();
      if (typeof CSS !== "undefined" && CSS.supports("color", color)) safe[key] = color;
    } else if (meta.kind === "number") {
      const match = value.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+))(?:px|rem|em)?$/i);
      const number = match ? Number(match[1]) : NaN;
      if (Number.isFinite(number) && number >= 0 && number <= 64) safe[key] = value.trim();
    } else if (value.trim() && /^[\w\s'",-]+$/.test(value)) {
      safe[key] = value.trim();
    }
  }
  return safe;
}

export const PRESET_NAMES = ["classic-dark", "classic-light", ...Object.keys(PRESET_CSS)] as const;

export interface ThemePresetMeta {
  name: string;
  label: string;
  /** 供预览色卡的四个代表色（从 CSS 变量抽） */
  swatch: { bg: string; card: string; accent: string; text: string };
}

export const PRESETS: ThemePresetMeta[] = [
  { name: "classic-dark", label: "时刻表 · 深色", swatch: { bg: "#0e141b", card: "#18222d", accent: "#6fa3f2", text: "#e7ecf1" } },
  { name: "classic-light", label: "时刻表 · 浅色", swatch: { bg: "#eef0f1", card: "#fbfcfc", accent: "#2b5fae", text: "#1b2a41" } },
  { name: "refined-minimal", label: "精致留白", swatch: { bg: "#f7f7f5", card: "#ffffff", accent: "#8a5a2b", text: "#26282d" } },
  { name: "glassmorphism", label: "玻璃拟态", swatch: { bg: "#e9eef7", card: "#ffffff", accent: "#3b6fe0", text: "#1c2433" } },
  { name: "warm-journal", label: "暖色手账", swatch: { bg: "#faf5ec", card: "#fffdf8", accent: "#c8642f", text: "#4a4238" } },
];

export function presetByName(name: string): ThemePresetMeta {
  return PRESETS.find((p) => p.name === name) ?? PRESETS[0];
}

type ThemeMode = "dark" | "light" | "auto";
type ThemeInput = boolean | ThemeMode;

let activeTheme: {
  presetName: string;
  mode: ThemeMode;
  overrides: ThemeOverrides;
} | undefined;

function resolveLightMode(mode: ThemeMode): boolean {
  return mode === "light"
    || (mode === "auto"
      && typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-color-scheme: light)").matches);
}

function normalizeThemeMode(theme: ThemeInput): ThemeMode {
  if (typeof theme === "boolean") return theme ? "light" : "dark";
  return theme;
}

function applyThemeDocument(presetName: string, mode: ThemeMode, overrides: ThemeOverrides): void {
  const root = document.documentElement;
  root.dataset.theme = resolveLightMode(mode) ? "light" : "dark";

  // 1) preset CSS
  let styleEl = document.getElementById("theme-preset") as HTMLStyleElement | null;
  const css = PRESET_CSS[presetName];
  if (!css) {
    styleEl?.remove(); // classic：回落静态 CSS
  } else {
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "theme-preset";
      document.head.append(styleEl);
    }
    if (styleEl.textContent !== css) styleEl.textContent = css;
  }

  // 2) 清掉之前的自定义属性，再重放当前 overrides。CSSStyleDeclaration
  // 的 Object.keys() 在 Chromium 中返回索引键；应通过 item() 读取真实属性名。
  const customProperties = Array.from({ length: root.style.length }, (_, index) => root.style.item(index))
    .filter((property) => property.startsWith("--"));
  for (const property of customProperties) root.style.removeProperty(property);
  for (const [k, v] of Object.entries(sanitizeThemeOverrides(overrides))) {
    root.style.setProperty(k, v);
  }
}

/**
 * 应用主题：preset CSS（动态注入 <style id="theme-preset">）+ overrides（写 root inline 变量）。
 * `auto` 使用系统明暗偏好，并在系统偏好变化时重新应用当前主题。
 */
export function applyTheme(presetName: string, theme: ThemeInput, overrides: ThemeOverrides): void {
  const mode = normalizeThemeMode(theme);
  activeTheme = { presetName, mode, overrides: { ...overrides } };
  applyThemeDocument(presetName, mode, overrides);
}

if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  const media = window.matchMedia("(prefers-color-scheme: light)");
  media.addEventListener?.("change", () => {
    if (activeTheme?.mode === "auto") {
      applyThemeDocument(activeTheme.presetName, activeTheme.mode, activeTheme.overrides);
    }
  });
}
