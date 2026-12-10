// 弹层：所有对话框共用同一套骨架（标题 / 内容 / 操作），支持叠层与焦点收束
import { el } from "./ui-shared.ts";
import { icon } from "./icons.ts";

export interface SheetOptions {
  title: string;
  kicker?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  role?: "dialog" | "alertdialog";
  /** Esc 和点击遮罩是否关闭，默认 true */
  dismissable?: boolean;
  /** 标题栏上方的自定义抬头（引导页的车票存根） */
  banner?: Node;
  body: (close: () => void) => Node | Array<Node | null | undefined>;
  actions?: (close: () => void) => Array<HTMLElement | null | undefined>;
  onClose?: () => void;
  focus?: HTMLElement | (() => HTMLElement | null | undefined);
}

export interface SheetHandle {
  panel: HTMLElement;
  backdrop: HTMLElement;
  close: () => void;
  dismissable: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const stack: SheetHandle[] = [];
let keyListenerInstalled = false;

function focusableNodes(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (node) => node.getAttribute("aria-hidden") !== "true" && node.getClientRects().length > 0,
  );
}

function onKeyDown(event: KeyboardEvent): void {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (event.key === "Escape") {
    if (top.dismissable) {
      event.preventDefault();
      top.close();
    }
    return;
  }
  if (event.key !== "Tab") return;
  const nodes = focusableNodes(top.panel);
  if (!nodes.length) {
    event.preventDefault();
    top.panel.focus();
    return;
  }
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !top.panel.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !top.panel.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/** 是否有弹层打开（全局快捷键据此让路） */
export function hasOpenSheet(): boolean {
  return stack.length > 0;
}

export function openSheet(options: SheetOptions): SheetHandle {
  if (!keyListenerInstalled) {
    keyListenerInstalled = true;
    document.addEventListener("keydown", onKeyDown);
  }

  const backdrop = el("div", { class: "sheet-backdrop" });
  const panel = el("section", {
    class: `sheet sheet-${options.size ?? "md"}${options.className ? ` ${options.className}` : ""}`,
    role: options.role ?? "dialog",
    "aria-modal": "true",
    "aria-label": options.title,
  });
  panel.tabIndex = -1;

  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dismissable = options.dismissable !== false;
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    const index = stack.indexOf(handle);
    if (index >= 0) stack.splice(index, 1);
    backdrop.remove();
    panel.remove();
    const lower = stack[stack.length - 1];
    if (lower) {
      lower.panel.inert = false;
    } else {
      const app = document.getElementById("app");
      if (app) app.inert = false;
    }
    if (previous?.isConnected) previous.focus({ preventScroll: true });
    options.onClose?.();
  };

  const handle: SheetHandle = { panel, backdrop, close, dismissable };

  const head = el(
    "div",
    { class: "sheet-head" },
    el(
      "div",
      {},
      options.kicker ? el("div", { class: "sheet-kicker" }, options.kicker) : null,
      el("h2", {}, options.title),
    ),
    dismissable
      ? el("button", { class: "icon-btn sheet-close", type: "button", "aria-label": "关闭", onclick: () => close() }, icon("close", 16))
      : null,
  );

  const body = el("div", { class: "sheet-body" });
  const content = options.body(close);
  if (Array.isArray(content)) body.append(...content.filter((node): node is Node => node != null));
  else body.append(content);
  panel.append(...(options.banner ? [options.banner] : []), head, body);

  const actions = (options.actions?.(close) ?? []).filter((node): node is HTMLElement => node != null);
  if (actions.length) panel.append(el("div", { class: "sheet-foot" }, ...actions));

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop && dismissable) close();
  });

  const lower = stack[stack.length - 1];
  if (lower) {
    lower.panel.inert = true;
  } else {
    const app = document.getElementById("app");
    if (app) app.inert = true;
  }
  stack.push(handle);
  document.body.append(backdrop, panel);

  const target = typeof options.focus === "function" ? options.focus() : options.focus;
  if (target) target.focus({ preventScroll: true });
  else panel.focus({ preventScroll: true });
  return handle;
}
