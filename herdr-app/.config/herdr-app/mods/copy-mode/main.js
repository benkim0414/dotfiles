// A vi-style copy mode for the focused terminal (tmux and herdr TUI muscle memory).
// The selection is the cursor: a one-cell selection in move state, anchor..end in select state.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, props, focused, closeOverlay, theme } from "herdr";

const MOTIONS = {
  h: "left", left: "left",
  j: "down", down: "down",
  k: "up", up: "up",
  l: "right", right: "right",
  "^": "line_start", "shift-^": "line_start", "shift-6": "line_start", home: "line_start",
  $: "line_end", "shift-$": "line_end", "shift-4": "line_end", end: "line_end",
  "shift-g": "end",
  "ctrl-b": "page_up", "ctrl-u": "page_up", pageup: "page_up",
  "ctrl-f": "page_down", "ctrl-d": "page_down", pagedown: "page_down",
};
const QUIT = new Set(["q", "escape", "ctrl-c", "ctrl-s"]);
const YANK = new Set(["y", "enter"]);
const MAX_COUNT = 999;

const HINTS = [
  ["hjkl", "move"],
  ["v", "select"],
  ["V", "line"],
  ["y", "copy"],
  ["q", "quit"],
];

function keycap(key, t) {
  return div().flex_none().px(5).rounded(4).border_1().border_color(t.border)
    .bg(t.surface).text_size(11).font_semibold().text_color(t.accent).child(key);
}

// Maps one keystroke to the next state and the commands to run, without side effects.
// state: { mode: "move" | "cell" | "line", count: string, pendingG: boolean }
export function copyKey(state, key) {
  const next = { ...state, pendingG: false };
  if (QUIT.has(key)) {
    return { state: next, actions: [["clear"], ["close"]] };
  }
  if (YANK.has(key)) {
    const actions = [];
    if (state.mode === "move") {
      actions.push(["select", "line"]);
    }
    return { state: next, actions: [...actions, ["copy"], ["clear"], ["close"]] };
  }
  if (/^[1-9]$/.test(key) || (key === "0" && state.count)) {
    next.count = String(Math.min(Number(state.count + key), MAX_COUNT));
    return { state: next, actions: [] };
  }
  next.count = "";
  if (key === "v" || key === "shift-v") {
    const mode = key === "v" ? "cell" : "line";
    if (state.mode === mode) {
      next.mode = "move";
      return { state: next, actions: [["collapse"]] };
    }
    next.mode = mode;
    return { state: next, actions: [["select", mode]] };
  }
  let direction;
  if (key === "g") {
    if (!state.pendingG) {
      next.count = state.count;
      next.pendingG = true;
      return { state: next, actions: [] };
    }
    direction = "home";
  } else if (key === "0") {
    direction = "line_start";
  } else {
    direction = MOTIONS[key];
  }
  if (!direction) {
    return { state: next, actions: [] };
  }
  let times = 1;
  if (!["home", "end", "line_start", "line_end"].includes(direction)) {
    times = Number(state.count) || 1;
  }
  const actions = Array.from({ length: times }, () => ["adjust", direction]);
  if (state.mode === "move") {
    actions.push(["collapse"]);
  }
  return { state: next, actions };
}

export default class CopyMode extends View {
  init(_props, cx) {
    this.state = { mode: "move", count: "", pendingG: false };
    this.closed = false;
    this.terminal = focused()?.terminal ?? null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!this.terminal) {
      this.closed = true;
      this.closeSelf();
      return;
    }
    this.cursor = "cursor";
    this.select("cell");
  }

  closeSelf() {
    const overlay = props()?.overlay;
    if (overlay) {
      closeOverlay(overlay);
    }
  }

  // The selection's moving end, read fresh. Falls back to the last known cell.
  end() {
    const current = focused();
    if (current?.terminal === this.terminal && current.selection) {
      this.cursor = current.selection.end;
    }
    return this.cursor;
  }

  select(mode) {
    run("terminal.select", { terminal: this.terminal, at: this.cursor, mode });
    this.end();
  }

  apply([action, arg]) {
    const terminal = this.terminal;
    if (action === "adjust") {
      run("terminal.adjust_selection", { terminal, direction: arg });
      this.end();
    } else if (action === "collapse") {
      this.end();
      this.select("cell");
    } else if (action === "select") {
      this.end();
      this.select(arg);
    } else if (action === "copy") {
      run("terminal.copy", {});
    } else if (action === "clear") {
      run("terminal.clear_selection", { terminal });
    } else if (action === "close") {
      this.closed = true;
      this.closeSelf();
    }
  }

  key(e, cx) {
    cx.stop_propagation();
    if (this.closed) {
      return;
    }
    let key = e.keystroke;
    if (e.key === "escape") {
      key = "escape";
    }
    const { state, actions } = copyKey(this.state, key);
    this.state = state;
    for (const action of actions) {
      this.apply(action);
    }
    cx.notify();
  }

  // Herdr closed the popup (Esc, a click beside it): leave no highlight behind.
  async close() {
    if (!this.closed && this.terminal) {
      this.closed = true;
      run("terminal.clear_selection", { terminal: this.terminal });
    }
  }

  render() {
    const t = theme();
    let title = "COPY";
    if (this.state.mode === "cell") {
      title = "COPY · VISUAL";
    } else if (this.state.mode === "line") {
      title = "COPY · VISUAL LINE";
    }
    if (this.state.count) {
      title += " · " + this.state.count;
    }
    return h_flex()
      .id("copy-mode")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .h_full()
      .px(14)
      .items_center()
      .justify_between()
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(12)
      .text_color(t.foreground)
      .child(div().font_semibold().text_color(t.accent).child(title))
      .child(h_flex().items_center().gap(10).children(HINTS.map(([key, label]) =>
        h_flex().items_center().gap(4).child(keycap(key, t)).child(div().text_color(t.muted).child(label)))));
  }
}
