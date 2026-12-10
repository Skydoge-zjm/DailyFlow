// 主题与外观：预设 + 逐项变量覆盖 + JSON 导入导出
import type { Settings } from "./types.ts";
import { PRESETS, PRESET_NAMES, THEME_VARS, sanitizeThemeOverrides, type ThemeOverrides } from "./themes.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { icon } from "./icons.ts";
import { openSheet } from "./sheet.ts";

function toHexColor(color: string): string {
  const value = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (match) {
    const toHex = (component: string) => Number(component).toString(16).padStart(2, "0");
    return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`;
  }
  return "#888888";
}

/** 把一组覆盖写到 :root 的内联变量上（预览用，不落盘） */
function applyInline(values: ThemeOverrides): void {
  const root = document.documentElement;
  const customProperties = Array.from({ length: root.style.length }, (_, index) => root.style.item(index)).filter((property) => property.startsWith("--"));
  for (const property of customProperties) root.style.removeProperty(property);
  for (const [key, value] of Object.entries(sanitizeThemeOverrides(values))) root.style.setProperty(key, value);
}

export function openThemePanel(opts: RenderOpts): void {
  const overrides: ThemeOverrides = { ...(opts.data.settings.theme_overrides || {}) };
  const presetGrid = el("div", { class: "preset-grid" });
  const varGrid = el("div", { class: "var-grid" });

  const rebuildPresets = () => {
    presetGrid.replaceChildren();
    for (const preset of PRESETS) {
      const active = (opts.data.settings.theme_preset || "classic-dark") === preset.name;
      presetGrid.append(
        el(
          "button",
          {
            class: `preset${active ? " is-active" : ""}`,
            type: "button",
            "aria-pressed": String(active),
            onclick: async () => {
              const patch: Partial<Settings> = { theme_preset: preset.name };
              if (preset.name === "classic-light") patch.theme = "light";
              else if (preset.name === "classic-dark") patch.theme = "dark";
              if (await opts.onSettings(patch)) {
                rebuildPresets();
                rebuildVars();
              }
            },
          },
          el(
            "span",
            { class: "preset-swatch", "aria-hidden": "true" },
            el("i", { style: `background:${preset.swatch.bg}` }),
            el("i", { style: `background:${preset.swatch.card}` }),
            el("i", { style: `background:${preset.swatch.accent}` }),
            el("i", { style: `background:${preset.swatch.text}` }),
          ),
          el("span", { class: "preset-name" }, preset.label),
        ),
      );
    }
  };

  const rebuildVars = () => {
    varGrid.replaceChildren();
    for (const variable of THEME_VARS) {
      const current = overrides[variable.key] ?? "";
      const id = `theme-var-${variable.key.slice(2)}`;
      const row = el("div", { class: "var-row" }, el("label", { for: id, title: variable.key }, variable.label));
      if (variable.kind === "color") {
        const computed = getComputedStyle(document.documentElement).getPropertyValue(variable.key).trim();
        const input = el("input", { type: "color", id, name: variable.key.slice(2), "aria-label": variable.label });
        input.value = toHexColor(current || computed || "#888888");
        const swatch = el("span", { class: "var-color", style: `background:${input.value}` }, input);
        input.addEventListener("input", () => {
          swatch.style.background = input.value;
          overrides[variable.key] = input.value;
          applyInline(overrides);
        });
        row.append(swatch);
      } else {
        const input = el("input", { class: "control", type: "text", id, name: variable.key.slice(2), placeholder: "默认", "aria-label": variable.label });
        input.value = current;
        input.addEventListener("change", () => {
          if (input.value.trim()) overrides[variable.key] = input.value.trim();
          else delete overrides[variable.key];
          applyInline(overrides);
        });
        row.append(input);
      }
      row.append(
        el(
          "button",
          {
            class: "icon-btn",
            type: "button",
            title: "恢复默认",
            "aria-label": `恢复「${variable.label}」的默认值`,
            onclick: () => {
              delete overrides[variable.key];
              applyInline(overrides);
              void opts.onSettings({ theme_overrides: { ...overrides } }).then(() => rebuildVars());
            },
          },
          icon("undo", 14),
        ),
      );
      varGrid.append(row);
    }
  };

  rebuildPresets();
  rebuildVars();

  const importInput = el("textarea", { class: "control", name: "theme-json", rows: "3", "aria-label": "主题 JSON", placeholder: '粘贴主题 JSON 导入，例如 {"preset":"warm-journal","overrides":{"--accent":"#e8965a"}}' });
  const importButton = el(
    "button",
    {
      class: "btn btn-sm",
      type: "button",
      onclick: async () => {
        try {
          const parsed: unknown = JSON.parse(importInput.value);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("主题 JSON 必须是对象");
          const record = parsed as Record<string, unknown>;
          const themeValue = record.theme;
          if (themeValue !== undefined && !["dark", "light", "auto"].includes(String(themeValue))) throw new Error("theme 必须是 dark、light 或 auto");
          const presetValue = record.preset;
          if (presetValue !== undefined && (typeof presetValue !== "string" || !PRESET_NAMES.some((name) => name === presetValue))) throw new Error("preset 不是受支持的主题");
          const overridesValue = record.overrides;
          if (overridesValue !== undefined && (!overridesValue || typeof overridesValue !== "object" || Array.isArray(overridesValue))) throw new Error("overrides 必须是对象");
          const imported = await opts.onSettings({
            theme: (themeValue as Settings["theme"] | undefined) || opts.data.settings.theme,
            theme_preset: (presetValue as string | undefined) || opts.data.settings.theme_preset,
            theme_overrides: (overridesValue as ThemeOverrides | undefined) || {},
          });
          if (imported) {
            handle.close();
            window.__dailyflow.toast("主题已导入");
          }
        } catch {
          window.__dailyflow.toast("主题 JSON 格式无效", true);
        }
      },
    },
    "导入",
  );

  const applyButton = el("button", { type: "button", class: "btn btn-primary" }, "应用自定义");
  const handle = openSheet({
    title: "主题与外观",
    kicker: "预设 · 自定义变量",
    size: "lg",
    focus: applyButton,
    // 没点「应用」就关掉：把内联变量还原成已保存的值
    onClose: () => applyInline(opts.data.settings.theme_overrides || {}),
    body: () => [
      el("section", { class: "sheet-section" }, el("h3", {}, "预设"), presetGrid),
      el("section", { class: "sheet-section" }, el("h3", {}, "自定义变量（覆盖当前预设）"), varGrid),
      el(
        "section",
        { class: "sheet-section" },
        el("h3", {}, "导入主题"),
        el("div", { class: "import-row" }, importInput, importButton),
      ),
    ],
    actions: (close) => [
      el(
        "button",
        {
          type: "button",
          class: "btn btn-ghost",
          onclick: async () => {
            for (const key of Object.keys(overrides)) delete overrides[key];
            rebuildVars();
            applyInline(overrides);
            await opts.onSettings({ theme_overrides: {} });
          },
        },
        "全部恢复默认",
      ),
      el(
        "button",
        {
          type: "button",
          class: "btn btn-ghost",
          onclick: async () => {
            const json = JSON.stringify(
              { preset: opts.data.settings.theme_preset, theme: opts.data.settings.theme, overrides: sanitizeThemeOverrides(overrides) },
              null,
              2,
            );
            try {
              await navigator.clipboard.writeText(json);
              window.__dailyflow.toast("主题 JSON 已复制到剪贴板");
            } catch {
              window.__dailyflow.toast("复制失败，请手动选择文本", true);
            }
          },
        },
        "导出 JSON",
      ),
      el("span", { class: "spacer" }),
      el("button", { type: "button", class: "btn", onclick: close }, "取消"),
      applyButton,
    ],
  });

  applyButton.addEventListener("click", async () => {
    if (await opts.onSettings({ theme_overrides: { ...overrides } })) handle.close();
  });
}
