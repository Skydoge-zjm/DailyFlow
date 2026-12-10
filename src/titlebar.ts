// 自绘标题栏：品牌、拖拽区、最小化/最大化/关闭，以及无边框窗口的边缘缩放热区。
// 浏览器预览（没有 Tauri 运行时）时仍然渲染，但窗口按钮不生效。
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Window as TauriWindow } from "@tauri-apps/api/window";
import { el } from "./ui-shared.ts";

let titlebar: HTMLElement | undefined;
let maximizeButton: HTMLButtonElement | undefined;
let nativeWindow: TauriWindow | undefined;
let resizeFrame: HTMLElement | undefined;

type ResizeDirection = "North" | "South" | "East" | "West" | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";

function tauriWindow(): TauriWindow | undefined {
  if (!("__TAURI_INTERNALS__" in window)) return undefined;
  if (!nativeWindow) {
    try {
      nativeWindow = getCurrentWindow();
    } catch {
      return undefined;
    }
  }
  return nativeWindow;
}

async function syncMaximizedState(): Promise<void> {
  const win = tauriWindow();
  if (!win) return;
  try {
    const maximized = await win.isMaximized();
    document.body.dataset.maximized = String(maximized);
    if (maximizeButton) {
      maximizeButton.dataset.state = maximized ? "restore" : "maximize";
      maximizeButton.title = maximized ? "还原" : "最大化";
      maximizeButton.setAttribute("aria-label", maximized ? "还原窗口" : "最大化窗口");
    }
  } catch {
    // 窗口正在销毁或状态不可读时忽略
  }
}

function makeControl(
  kind: "minimize" | "maximize" | "close",
  label: string,
  run: () => void,
  glyphs: string[],
): HTMLButtonElement {
  const button = el(
    "button",
    { class: `win-control win-${kind}`, type: "button", title: label, "aria-label": label, tabindex: "-1" },
  );
  for (const glyph of glyphs) button.append(el("span", { class: `win-glyph ${glyph}`, "aria-hidden": "true" }));
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    run();
  });
  // 双击按钮不应触发标题栏的最大化/还原
  button.addEventListener("dblclick", (event) => event.stopPropagation());
  return button;
}

function buildResizeFrame(): HTMLElement {
  const directions: Array<[string, ResizeDirection]> = [
    ["r-n", "North"],
    ["r-s", "South"],
    ["r-e", "East"],
    ["r-w", "West"],
    ["r-ne", "NorthEast"],
    ["r-nw", "NorthWest"],
    ["r-se", "SouthEast"],
    ["r-sw", "SouthWest"],
  ];
  const frame = el("div", { class: "resize-frame", "aria-hidden": "true" });
  for (const [className, direction] of directions) {
    const strip = el("span", { class: className });
    strip.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      void tauriWindow()?.startResizeDragging(direction);
    });
    frame.append(strip);
  }
  return frame;
}

export function buildTitlebar(): HTMLElement {
  if (titlebar) return titlebar;

  const win = tauriWindow();
  const minimize = makeControl("minimize", "最小化", () => void win?.minimize(), ["glyph-min"]);
  maximizeButton = makeControl("maximize", "最大化", () => void win?.toggleMaximize(), ["glyph-max", "glyph-restore"]);
  const close = makeControl("close", "关闭", () => void win?.close(), ["glyph-close"]);

  titlebar = el(
    "header",
    { class: "titlebar" },
    el(
      "div",
      { class: "titlebar-brand" },
      el("div", { class: "brand", "aria-hidden": "true" }, el("i")),
      el("span", { class: "titlebar-name" }, "DailyFlow"),
    ),
    el("span", { class: "titlebar-sub" }, "个人节奏工作台"),
    el("div", { class: "spacer" }),
    el("div", { class: "win-controls", role: "group", "aria-label": "窗口控制" }, minimize, maximizeButton, close),
  );

  resizeFrame = buildResizeFrame();
  document.body.append(resizeFrame);

  if (win) {
    void syncMaximizedState();
    void win.onResized(() => void syncMaximizedState()).catch(() => undefined);
  }
  return titlebar;
}
