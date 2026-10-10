import { el } from "./ui-shared.ts";

export function confirmDanger(title: string, description: string): Promise<boolean> {
  return new Promise((resolve) => {
    const backdrop = el("div", { class: "confirm-backdrop" });
    const panel = el("section", { class: "confirm-dialog", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "confirm-title" });
    const close = (result: boolean) => {
      window.removeEventListener("keydown", onKeydown);
      backdrop.remove();
      panel.remove();
      resolve(result);
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(false);
      }
    };
    const dangerButton = el("button", { type: "button", class: "confirm-danger-button", onclick: () => close(true) }, "确认删除");
    backdrop.addEventListener("click", (event) => { if (event.target === backdrop) close(false); });
    window.addEventListener("keydown", onKeydown);
    panel.append(
      el("div", { class: "confirm-dialog-mark", "aria-hidden": "true" }, "!"),
      el("h2", { id: "confirm-title" }, title),
      el("p", {}, description),
      el("div", { class: "confirm-dialog-actions" }, el("button", { type: "button", class: "mini-btn", onclick: () => close(false) }, "取消"), dangerButton),
    );
    document.body.append(backdrop, panel);
    dangerButton.focus({ preventScroll: true });
  });
}
