// 桌面便签列表（主窗口侧栏）
import { invoke } from "@tauri-apps/api/core";
import type { Data } from "./types.ts";
import { noteDeleteArgs, noteVisibilityArgs, undoArgs } from "./cli-args.ts";
import { el, type RenderOpts } from "./ui-shared.ts";
import { icon } from "./icons.ts";

export const NOTE_COLORS: Record<string, string> = {
  yellow: "#f7e9a8",
  green: "#cfe8cf",
  blue: "#cbe3f3",
  pink: "#f3d6de",
  purple: "#ded3ee",
  dark: "#1f2228",
};

export function notesPanel(data: Data, opts: RenderOpts): HTMLElement {
  const list = el("div", { class: "lane-list" });

  for (const note of data.notes) {
    const toggle = el(
      "button",
      {
        class: "icon-btn",
        type: "button",
        title: note.visible ? "隐藏便签窗口" : "显示便签窗口",
        "aria-label": `${note.visible ? "隐藏" : "显示"}便签「${note.title || note.body.split("\n")[0] || "空"}」`,
        "data-focus-key": `note-toggle-${note.id}`,
        onclick: (event: unknown) => {
          (event as Event).stopPropagation();
          void (async () => {
            const result = await opts.onCall(noteVisibilityArgs(note.id, !note.visible));
            if (result.ok && note.visible) await closeWindow(note.id);
          })();
        },
      },
      icon(note.visible ? "done" : "open", 15),
    );
    const remove = el(
      "button",
      {
        class: "icon-btn is-danger",
        type: "button",
        title: "删除便签",
        "aria-label": `删除便签「${note.title || note.body.split("\n")[0] || "空"}」`,
        onclick: (event: unknown) => {
          (event as Event).stopPropagation();
          void (async () => {
            const result = await opts.onCall(noteDeleteArgs(note.id));
            if (!result.ok) return;
            await closeWindow(note.id);
            window.__dailyflow.undoToast("已删除便签", async () => {
              await opts.onCall(undoArgs(note.id));
            });
          })();
        },
      },
      icon("trash", 15),
    );
    list.append(
      el(
        "div",
        {
          class: "note-row",
          role: "button",
          tabindex: "0",
          title: "打开便签窗口",
          "data-focus-key": `note-${note.id}`,
          onclick: () => opts.onOpenNote(note),
          onkeydown: (event: unknown) => {
            const key = (event as KeyboardEvent).key;
            if (key === "Enter" || key === " ") {
              (event as KeyboardEvent).preventDefault();
              opts.onOpenNote(note);
            }
          },
        },
        el("span", { class: "note-swatch", style: `background:${NOTE_COLORS[note.color] || NOTE_COLORS.yellow}` }),
        el(
          "div",
          { class: "note-copy" },
          el("div", { class: "note-name" }, note.title || note.body.split("\n")[0] || "（空）"),
          el("div", { class: "note-state" }, note.visible ? "已显示" : "已隐藏"),
        ),
        toggle,
        remove,
      ),
    );
  }

  return el(
    "section",
    { class: "lane-section" },
    el(
      "h3",
      { class: "lane-title" },
      "桌面便签",
      el("span", { class: "lane-count" }, String(data.notes.length)),
      el("button", { class: "lane-link", type: "button", onclick: () => opts.onNewNote() }, "新建"),
    ),
    data.notes.length ? list : el("p", { class: "lane-empty" }, "还没有便签。"),
  );
}

async function closeWindow(id: string): Promise<void> {
  await invoke("fe_close_note_window", { id });
}
