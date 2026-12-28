import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { icon } from "./icons.ts";
import { el } from "./ui-shared.ts";

interface Conversation {
  revision: number;
  turns: { question: string; answer: string; failed: boolean }[];
  status: string | null;
}

interface ChatOptions {
  background: HTMLElement[];
  onOpen: () => void;
  onFinish: () => Promise<void>;
}

export function widgetChat(options: ChatOptions): HTMLElement {
  const button = (name: "down" | "newChat", label: string) =>
    el("button", { class: "widget-btn", type: "button", title: label, "aria-label": label }, icon(name, 16));
  const fold = button("down", "折叠对话（Esc）");
  const fresh = button("newChat", "新建对话");
  const header = el("div", { class: "w-chat-head" }, fold, el("strong", {}, "Claude Code"), fresh);
  const log = el("div", { class: "w-chat-log", role: "log", "aria-label": "与 Claude 的对话" });
  const editor = el("textarea", {
    rows: "1", maxlength: "4000", autocomplete: "off", "aria-label": "发消息给 Claude",
    title: "回车交给 Claude，Shift + 回车换行",
  });
  const action = el("button", { type: "button" });
  const row = el("div", { class: "w-addrow" }, editor, action);
  const surface = el("div", { class: "w-chat" }, header, log, row);
  // The fixed slot keeps the timetable in place behind the expanding composer.
  const anchor = el("div", { class: "w-chat-anchor" }, surface);
  let state: Conversation = { revision: -1, turns: [], status: null };
  let expanded = false;
  let pending = false;
  let unread = false;
  let failure = "";
  let motion: Animation | undefined;

  function controls() {
    const busy = !!state.status;
    const stop = expanded && busy;
    const showReply = !expanded && (unread || busy);
    const label = stop ? "停止生成" : showReply && (!editor.value.trim() || busy) ? "查看对话"
      : !expanded && !editor.value.trim() ? "打开 Claude 对话" : "发给 Claude";
    action.title = label;
    action.setAttribute("aria-label", label);
    action.disabled = pending || (expanded && !busy && !editor.value.trim());
    action.classList.toggle("has-update", showReply);
    action.classList.toggle("is-processing", !expanded && busy);
    action.replaceChildren(icon(stop ? "stop" : expanded ? "send" : showReply ? "chat" : "plus", stop ? 13 : 16));
    fresh.disabled = pending || busy || !state.turns.length;
    editor.placeholder = expanded ? busy ? "可以先写下一句…" : "继续对话…" : "输入安排 · 回车发给 Claude";
  }

  function render() {
    const items = document.createDocumentFragment();
    for (const turn of state.turns) {
      items.append(el("div", { class: "w-chat-question" }, turn.question));
      if (turn.answer) {
        const answer = el("div", { class: "w-chat-answer" + (turn.failed ? " is-error" : "") }, turn.answer);
        if (turn.failed) {
          const edit = el("button", { class: "w-chat-reuse", type: "button" }, "重新编辑");
          edit.onclick = () => {
            editor.value = turn.question;
            editor.focus();
            controls();
          };
          answer.append(edit);
        }
        items.append(answer);
      }
    }
    if (state.status) items.append(el("div", { class: "w-chat-status", role: "status" }, state.status));
    if (failure) items.append(el("div", { class: "w-chat-answer is-error", role: "alert" }, failure));
    if (!items.childElementCount) {
      items.append(el("div", { class: "w-empty" }, icon("chat", 20), el("strong", {}, "今天想安排什么？"), el("div", {}, "试试「明天下午三点开会，提前十分钟提醒我」")));
    }
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 32;
    log.replaceChildren(items);
    if (atEnd || !expanded) log.scrollTop = log.scrollHeight;
    controls();
  }

  function apply(next: Conversation) {
    if (next.revision <= state.revision) return;
    const finished = !!state.status && !next.status;
    const started = !!next.status && !state.status;
    unread = !expanded && (finished || (state.revision < 0 && next.turns.length > 0));
    state = next;
    failure = "";
    render();
    if (started) log.scrollTop = log.scrollHeight;
    if (finished) void options.onFinish();
  }

  function expand(open: boolean) {
    if (open === expanded) return;
    expanded = open;
    motion?.cancel();
    if (open) {
      options.onOpen();
      unread = false;
      surface.classList.add("is-open");
      log.scrollTop = log.scrollHeight;
    }
    for (const section of options.background) section.inert = open;
    header.inert = log.inert = !open;
    controls();
    editor.focus({ preventScroll: true });
    const finish = () => surface.classList.toggle("is-open", expanded);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    const slot = anchor.getBoundingClientRect();
    const panel = surface.getBoundingClientRect();
    const inset = [slot.top - panel.top, panel.right - slot.right, panel.bottom - slot.bottom, slot.left - panel.left];
    const collapsed = "inset(" + inset.map(n => n + "px").join(" ") + " round 6px)";
    const timing: KeyframeAnimationOptions = {
      duration: open ? 240 : 175, direction: open ? "normal" : "reverse", easing: "cubic-bezier(.2,.75,.25,1)",
    };
    motion = surface.animate({ clipPath: [collapsed, "inset(0px round 0px)"] }, timing);
    motion.onfinish = finish;
    row.animate({ transform: ["translateY(" + (slot.bottom - row.getBoundingClientRect().bottom) + "px)", "none"] }, timing);
  }

  async function request(command: string, message?: string) {
    if (pending) return;
    pending = true;
    failure = "";
    controls();
    try {
      await ready;
      await invoke(command, message === undefined ? {} : { message });
      if (message && editor.value.trim() === message) editor.value = "";
    } catch (error) {
      failure = typeof error === "string" ? error : "无法连接 Claude Code，请稍后再试。";
      render();
    } finally {
      pending = false;
      controls();
    }
  }

  function send() {
    const message = editor.value.trim();
    expand(true);
    if (message && !state.status) void request("fe_chat_send", message);
  }

  action.onclick = () => {
    if (expanded && state.status) void request("fe_chat_stop");
    else send();
  };
  fold.onclick = () => expand(false);
  fresh.onclick = () => {
    void request("fe_chat_reset");
    editor.focus();
  };
  header.addEventListener("mousedown", event => {
    if (event.button === 0 && !(event.target as Element).closest("button")) void invoke("fe_widget_drag");
  });
  editor.addEventListener("input", controls);
  surface.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      expand(false);
    } else if (event.key === "Enter" && event.target === editor && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat && (editor.value.trim() || !expanded)) send();
    }
  });

  render();
  const ready = listen<Conversation>("widget-chat", event => apply(event.payload))
    .then(() => invoke<Conversation>("fe_chat_state"))
    .then(apply);
  void ready.catch(() => {
    failure = "无法读取对话，请重新打开悬浮窗。";
    render();
  });
  return anchor;
}
