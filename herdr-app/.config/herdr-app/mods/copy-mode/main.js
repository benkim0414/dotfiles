// A vi-style copy mode for the focused terminal (tmux and herdr TUI muscle memory).
// The selection is the cursor: one cell in move state, anchor..end in select state.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, props, focused, closeOverlay, theme, terminals, panes } from "herdr";

const MOTIONS = {
  h: "left", left: "left",
  j: "down", down: "down",
  k: "up", up: "up",
  l: "right", right: "right",
  "^": "line_start", "shift-^": "line_start", "shift-6": "line_start", home: "line_start",
  $: "line_end", "shift-$": "line_end", "shift-4": "line_end", end: "line_end",
  "shift-g": "bottom",
  "ctrl-u": "half_up", "ctrl-d": "half_down",
  "ctrl-b": "page_up", pageup: "page_up",
  "ctrl-f": "page_down", pagedown: "page_down",
};
// Motions that a count does not repeat.
const ABSOLUTE = new Set(["top", "bottom", "line_start", "line_end"]);
const QUIT = new Set(["q", "escape", "ctrl-c", "ctrl-s"]);
const YANK = new Set(["y", "enter"]);
const MAX_COUNT = 999;
// focused().selection and panes() show a command's result a frame or more after run().
const SETTLE_STEP_MS = 8;
const SETTLE_LIMIT_MS = 150;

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

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Maps one keystroke to the next state and the steps to run, without side effects.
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
  if (key === "v" || key === "space" || key === "shift-v") {
    let mode = "cell";
    if (key === "shift-v") {
      mode = "line";
    }
    if (state.mode === mode) {
      next.mode = "move";
      return { state: next, actions: [["collapse"]] };
    }
    next.mode = mode;
    return { state: next, actions: [["select", mode]] };
  }
  let motion;
  if (key === "g") {
    if (!state.pendingG) {
      next.count = state.count;
      next.pendingG = true;
      return { state: next, actions: [] };
    }
    motion = "top";
  } else if (key === "0") {
    motion = "line_start";
  } else {
    motion = MOTIONS[key];
  }
  if (!motion) {
    return { state: next, actions: [] };
  }
  let times = Number(state.count) || 1;
  if (ABSOLUTE.has(motion)) {
    times = 1;
  }
  return { state: next, actions: [["move", motion, times, state.mode !== "move"]] };
}

// The cell a motion reaches from `at`, inside the screen and history.
// g: { cols, total, len } with rows counted from the oldest history row.
export function target(at, motion, times, g) {
  const half = Math.max(1, Math.floor(g.len / 2));
  const rowStep = { up: -1, down: 1, half_up: -half, half_down: half, page_up: -g.len, page_down: g.len }[motion];
  const colStep = { left: -1, right: 1 }[motion];
  let { row, col } = at;
  if (rowStep) {
    row += rowStep * times;
  } else if (colStep) {
    col += colStep * times;
  } else if (motion === "top") {
    row = 0;
    col = 0;
  } else if (motion === "bottom") {
    row = g.total - 1;
    col = 0;
  } else if (motion === "line_start") {
    col = 0;
  } else if (motion === "line_end") {
    col = g.cols - 1;
  }
  return { row: clamp(row, 0, g.total - 1), col: clamp(col, 0, g.cols - 1) };
}

// adjust_selection directions for select state. Half pages step a line at a time.
function adjustSteps(motion, times, g) {
  if (motion === "half_up" || motion === "half_down") {
    const lines = g ? Math.max(1, Math.floor(g.len / 2)) : 1;
    const dir = motion === "half_up" ? "up" : "down";
    if (!g) {
      return Array(times).fill(motion === "half_up" ? "page_up" : "page_down");
    }
    return Array(lines * times).fill(dir);
  }
  const dir = { top: "home", bottom: "end" }[motion] ?? motion;
  return Array(times).fill(dir);
}

export default class CopyMode extends View {
  init(_props, cx) {
    this.cx = cx;
    this.state = { mode: "move", count: "", pendingG: false };
    this.closed = false;
    this.scrolled = false;
    this.queue = [];
    this.idle = Promise.resolve();
    this.terminal = focused()?.terminal ?? null;
    this.cursor = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (!this.terminal) {
      this.closed = true;
      this.closeSelf();
      return;
    }
    this.enqueue([["start"]]);
  }

  closeSelf() {
    const overlay = props()?.overlay;
    if (overlay) {
      closeOverlay(overlay);
    }
  }

  selection() {
    const current = focused();
    if (current?.terminal !== this.terminal) {
      return null;
    }
    return current.selection ?? null;
  }

  // Size and view of the terminal, read fresh. Null when Herdr does not report them.
  // The alternate screen (vim, less) has no history: its rows are the screen rows.
  geometry() {
    const record = terminals().find(t => t.address === this.terminal);
    if (!record?.cols || !record?.rows) {
      return null;
    }
    const pane = panes().find(p => p.terminal === this.terminal);
    if (!pane) {
      return null;
    }
    if (!pane.scroll) {
      return { cols: record.cols, total: record.rows, len: record.rows, offset: 0, history: false };
    }
    const { total, offset, len } = pane.scroll;
    return { cols: record.cols, total, len, offset, history: true };
  }

  // Waits until read() differs from `before`. A step at an edge changes nothing,
  // so stop waiting after a limit.
  async settle(read, before) {
    const old = JSON.stringify(before);
    for (let waited = 0; waited < SETTLE_LIMIT_MS; waited += SETTLE_STEP_MS) {
      await this.cx.sleep(SETTLE_STEP_MS);
      if (JSON.stringify(read()) !== old) {
        return;
      }
    }
  }

  async readCursor(before) {
    await this.settle(() => this.selection(), before);
    const now = this.selection();
    if (now) {
      this.cursor = now.end;
    }
  }

  select(at, mode) {
    run("terminal.select", { terminal: this.terminal, at, mode });
  }

  async scroll(lines) {
    if (!lines) {
      return;
    }
    const before = this.geometry()?.offset;
    run("terminal.scroll", { terminal: this.terminal, lines });
    this.scrolled = true;
    await this.settle(() => this.geometry()?.offset, before);
  }

  // Scrolls the view by `delta` (half and full pages), then just enough to show `row`.
  async follow(row, delta) {
    let g = this.geometry();
    if (!g?.history) {
      return;
    }
    if (delta) {
      await this.scroll(clamp(g.offset + delta, 0, g.total - g.len) - g.offset);
      g = this.geometry();
    }
    if (row < g.offset) {
      await this.scroll(row - g.offset);
    } else if (row > g.offset + g.len - 1) {
      await this.scroll(row - (g.offset + g.len - 1));
    }
  }

  async move(motion, times, selecting) {
    const g = this.geometry();
    if (selecting || !g || !this.cursor) {
      // adjust_selection keeps the anchor and makes the view follow the moving end.
      const before = this.selection();
      for (const direction of adjustSteps(motion, times, g)) {
        run("terminal.adjust_selection", { terminal: this.terminal, direction });
      }
      await this.readCursor(before);
      if (!selecting) {
        this.select(this.cursor, "cell");
      }
      return;
    }
    // One cell straight to the target: no wider selection shows for a frame.
    const from = this.cursor;
    const to = target(from, motion, times, g);
    this.cursor = to;
    this.select(to, "cell");
    let delta = 0;
    if (motion.startsWith("half_") || motion.startsWith("page_")) {
      delta = to.row - from.row;
    }
    await this.follow(to.row, delta);
  }

  async apply([action, ...args]) {
    const terminal = this.terminal;
    if (action === "start") {
      const before = this.selection();
      this.select("cursor", "cell");
      await this.readCursor(before);
    } else if (action === "move") {
      await this.move(...args);
    } else if (action === "select") {
      this.select(this.cursor ?? "cursor", args[0]);
    } else if (action === "collapse") {
      await this.readCursor(this.selection());
      this.select(this.cursor ?? "cursor", "cell");
    } else if (action === "copy") {
      run("terminal.copy", {});
    } else if (action === "clear") {
      run("terminal.clear_selection", { terminal });
      if (this.scrolled) {
        run("terminal.scroll", { terminal, to: "bottom" });
      }
    } else if (action === "close") {
      this.closed = true;
      this.queue = [];
      this.closeSelf();
    }
  }

  // Runs steps one at a time, in key order.
  enqueue(actions) {
    this.queue.push(...actions);
    if (this.draining) {
      return;
    }
    this.draining = true;
    this.idle = (async () => {
      try {
        while (this.queue.length) {
          await this.apply(this.queue.shift());
        }
      } finally {
        this.draining = false;
        if (!this.closed) {
          this.cx.notify();
        }
      }
    })();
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
    if (actions.some(([action]) => action === "close")) {
      // Quit and copy go first: drop motions that are still waiting.
      this.queue = this.queue.filter(([action]) => action !== "move");
    }
    this.enqueue(actions);
    cx.notify();
  }

  // Herdr closed the popup (Esc, a click beside it): leave no highlight behind.
  async close() {
    if (!this.closed && this.terminal) {
      this.closed = true;
      this.queue = [];
      run("terminal.clear_selection", { terminal: this.terminal });
      if (this.scrolled) {
        run("terminal.scroll", { terminal: this.terminal, to: "bottom" });
      }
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