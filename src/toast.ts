// 提示条：底部居中的一句话，可带撤销
import { el } from "./ui-shared.ts";

let toastTimer: number | undefined;

function show(node: HTMLElement, duration: number): void {
  document.querySelector(".toast")?.remove();
  document.body.append(node);
  requestAnimationFrame(() => node.classList.add("show"));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    node.classList.remove("show");
    window.setTimeout(() => node.remove(), 220);
  }, duration);
}

export function toast(message: string, isError = false): void {
  show(el("div", { class: `toast${isError ? " error" : ""}`, role: "status" }, message), 2200);
}

/** 带撤销按钮的提示（删除误操作恢复用） */
export function undoToast(message: string, onUndo: () => Promise<void>): void {
  const button = el("button", { class: "toast-undo", type: "button" }, "撤销");
  const node = el("div", { class: "toast", role: "status" }, message, button);
  button.addEventListener("click", () => {
    node.remove();
    void onUndo();
  });
  show(node, 5000);
}
