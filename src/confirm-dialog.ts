// 危险操作确认
import { el } from "./ui-shared.ts";
import { openSheet } from "./sheet.ts";

export function confirmDanger(title: string, description: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const confirm = el("button", { type: "button", class: "btn btn-danger" }, "确认删除");
    const handle = openSheet({
      title,
      size: "sm",
      role: "alertdialog",
      body: () => el("div", { class: "confirm-body" }, el("span", { class: "confirm-mark", "aria-hidden": "true" }, "!"), el("p", { class: "sheet-lead" }, description)),
      focus: confirm,
      onClose: () => finish(false),
      actions: (close) => [
        el("span", { class: "spacer" }),
        el("button", { type: "button", class: "btn", onclick: close }, "取消"),
        confirm,
      ],
    });
    confirm.addEventListener("click", () => {
      finish(true);
      handle.close();
    });
  });
}
