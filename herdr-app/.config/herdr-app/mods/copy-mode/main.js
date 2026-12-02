// A vi-style copy mode for the focused terminal (tmux and herdr TUI muscle memory).
// The selection is the cursor: one cell in move state, anchor..end in select state.
import { View, div } from "gpui-kit";
import { h_flex, InputState, Input } from "gpui-base";
import { run, props, focused, closeOverlay, theme, terminals, panes, hc } from "herdr";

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
  w: "word_next", b: "word_back", e: "word_end",
  "{": "para_up", "shift-{": "para_up", "shift-[": "para_up",
  "}": "para_down", "shift-}": "para_down", "shift-]": "para_down",
};
// Motions that need the terminal's text (read with `hc read`).
const TEXT = new Set(["word_next", "word_back", "word_end", "para_up", "para_down"]);
const SEARCH = { "/": "forward", slash: "forward", "?": "backward", "shift-?": "backward", "shift-/": "backward" };
// Motions that a count does not repeat.
const ABSOLUTE = new Set(["top", "bottom", "line_start", "line_end"]);
const QUIT = new Set(["q", "escape", "ctrl-c", "ctrl-s"]);
const YANK = new Set(["y", "enter"]);
const MAX_COUNT = 999;
// focused().selection and panes() show a command's result a frame or more after run().
const SETTLE_STEP_MS = 8;
const SETTLE_LIMIT_MS = 150;

// The same hints as the herdr TUI's copy-mode bar, as keycaps like the prefix panel's.
// The prefix opens the popup at the bottom center; mod.json is the place for mod.open.
const HINTS = [
  [["h/j/k/l", "w/b/e", "{ }"], "move"],
  [["/", "?"], "search"],
  [["n/N"], "repeat"],
  [["v/space"], "select"],
  [["y/enter"], "copy"],
  [["q/esc"], "exit"],
];
// While a selection is open, Esc clears it and only q exits, as in the TUI.
const SELECTING_HINTS = [
  [["h/j/k/l", "w/b/e", "{ }"], "move"],
  [["/", "?"], "search"],
  [["n/N"], "repeat"],
  [["v/space"], "selecting"],
  [["y/enter"], "copy"],
  [["esc"], "clear"],
  [["q"], "exit"],
];
const BADGES = { move: "COPY", cell: "VISUAL", line: "V-LINE" };

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Maps one keystroke to the next state and the steps to run, without side effects.
// state: { mode: "move" | "cell" | "line", count: string, pendingG: boolean }
export function copyKey(state, key) {
  const next = { ...state, pendingG: false };
  if (key === "escape" && state.mode !== "move") {
    next.count = "";
    next.mode = "move";
    return { state: next, actions: [["collapse"]] };
  }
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
  if (SEARCH[key]) {
    return { state: next, actions: [["prompt", SEARCH[key]]] };
  }
  if (key === "n" || key === "shift-n") {
    const times = Number(state.count) || 1;
    const dir = key === "n" ? "same" : "reverse";
    return { state: next, actions: [["find", dir, times, state.mode !== "move"]] };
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

// Cells a character takes: 2 for East Asian wide characters and emoji, 0 for marks.
export function cellWidth(ch) {
  const c = ch.codePointAt(0);
  if (/\p{M}/u.test(ch) || c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) {
    return 0;
  }
  const wide = (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3)
    || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60)
    || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd);
  return wide ? 2 : 1;
}

// Logical lines to screen rows of `cols` cells. A wide character's second cell is "".
// wrapped: the line goes on in the next row.
export function wrapRows(lines, cols) {
  const rows = [];
  for (const line of lines) {
    let cells = [];
    for (const ch of line) {
      const w = cellWidth(ch);
      if (w === 0) {
        if (cells.length) {
          cells[cells.length - 1] += ch;
        }
        continue;
      }
      if (cells.length + w > cols) {
        rows.push({ cells, wrapped: true });
        cells = [];
      }
      cells.push(ch);
      if (w === 2) {
        cells.push("");
      }
    }
    rows.push({ cells, wrapped: false });
  }
  return rows;
}

const splitLines = (text) => text.replace(/\n$/, "").split("\n");

// The rows of the screen and history, bottom row last. `hc read` history is logical lines and
// can be shorter than Herdr's, so it is wrapped and aligned to the screen above it.
// The screen text is exact: one line for each screen row.
export function buildText(history, screen, g) {
  let screenRows = [];
  if (screen != null) {
    screenRows = splitLines(screen).map(line => {
      const row = wrapRows([line], g.cols)[0];
      row.wrapped = row.cells.length >= g.cols;
      return row;
    });
  }
  let rows = screenRows;
  if (history != null) {
    const all = wrapRows(splitLines(history), g.cols);
    rows = [...all.slice(0, Math.max(0, all.length - screenRows.length)), ...rows];
  }
  const base = g.total - rows.length;
  const at = (r) => rows[r - base];
  return {
    total: g.total,
    cells: (r) => at(r)?.cells ?? [],
    wrapped: (r) => at(r)?.wrapped ?? false,
  };
}

// 0 blank, 1 punctuation, 2 word characters (vi word classes), 3 an empty row.
const charClass = (ch) => {
  if (ch === undefined || ch.trim() === "") {
    return 0;
  }
  return /^[\p{L}\p{N}_]/u.test(ch) ? 2 : 1;
};

// The places a word motion can stop in row r, in reading order. A row that ends a line
// ends with a blank; an empty row is a stop of its own, as in vi.
function stops(text, r) {
  const cells = text.cells(r);
  const out = [];
  cells.forEach((ch, col) => {
    if (ch !== "") {
      out.push({ row: r, col, k: charClass(ch) });
    }
  });
  if (!out.some(s => s.k)) {
    return [{ row: r, col: 0, k: 3 }];
  }
  if (!text.wrapped(r)) {
    out.push({ row: r, col: cells.length, k: 0, brk: true });
  }
  return out;
}

function walker(text, at) {
  let row = at.row;
  let list = stops(text, row);
  let i = 0;
  while (i + 1 < list.length && list[i + 1].col <= at.col) {
    i++;
  }
  return {
    get: () => list[i],
    step(dir) {
      if (i + dir >= 0 && i + dir < list.length) {
        i += dir;
        return true;
      }
      if (row + dir < 0 || row + dir >= text.total) {
        return false;
      }
      row += dir;
      list = stops(text, row);
      i = dir > 0 ? 0 : list.length - 1;
      return true;
    },
  };
}

const cellOf = (s) => ({ row: s.row, col: s.col });

// w, b and e over the terminal's text, as in vi.
export function wordMotion(text, at, motion) {
  const w = walker(text, at);
  if (motion === "word_next") {
    const k = w.get().k;
    if (k === 3) {
      w.step(1);
    } else if (k) {
      while (w.get().k === k && w.step(1)) { /* skip the word */ }
    }
    while (w.get().k === 0 && w.step(1)) { /* skip blanks */ }
    if (w.get().k === 0) {
      return at;
    }
    return cellOf(w.get());
  }
  if (motion === "word_end") {
    if (!w.step(1)) {
      return at;
    }
    while ((w.get().k === 0 || w.get().k === 3) && w.step(1)) { /* skip blanks */ }
    const k = w.get().k;
    if (k === 0 || k === 3) {
      return at;
    }
    while (w.step(1)) {
      if (w.get().k !== k) {
        w.step(-1);
        break;
      }
    }
    return cellOf(w.get());
  }
  if (!w.step(-1)) {
    return at;
  }
  while (w.get().k === 0 && w.step(-1)) { /* skip blanks */ }
  const k = w.get().k;
  if (k === 0) {
    return at;
  }
  if (k !== 3) {
    while (w.step(-1)) {
      if (w.get().k !== k) {
        w.step(1);
        break;
      }
    }
  }
  return cellOf(w.get());
}

const blankRow = (text, r) => text.cells(r).every(ch => ch.trim() === "");

// { and }: the blank row before or after the paragraph, as in vi.
export function paragraphMotion(text, at, motion) {
  const dir = motion === "para_down" ? 1 : -1;
  const last = text.total - 1;
  let r = at.row;
  while (r >= 0 && r <= last && blankRow(text, r)) {
    r += dir;
  }
  while (r >= 0 && r <= last && !blankRow(text, r)) {
    r += dir;
  }
  return { row: clamp(r, 0, last), col: 0 };
}

// Row r as a string, with the cell column of each UTF-16 index.
function rowText(text, r) {
  let s = "";
  const cols = [];
  text.cells(r).forEach((ch, col) => {
    for (let i = 0; i < ch.length; i++) {
      cols.push(col);
    }
    s += ch;
  });
  return { s, cols };
}

// The next match of query from `at` (not at `at` itself), wrapping around.
// Upper case in the query makes the search match case.
export function findMatch(text, at, query, dir) {
  if (!query) {
    return null;
  }
  const exact = query !== query.toLowerCase();
  const norm = (s) => exact ? s : s.toLowerCase();
  const q = norm(query);
  const n = text.total;
  for (let i = 0; i <= n; i++) {
    const r = ((at.row + dir * i) % n + n) % n;
    const { s, cols } = rowText(text, r);
    const line = norm(s);
    const hits = [];
    for (let idx = line.indexOf(q); idx >= 0; idx = line.indexOf(q, idx + 1)) {
      hits.push(cols[idx]);
    }
    let ok = hits;
    if (i === 0) {
      ok = hits.filter(col => dir > 0 ? col > at.col : col < at.col);
    } else if (i === n) {
      ok = hits.filter(col => dir > 0 ? col <= at.col : col >= at.col);
    }
    if (ok.length) {
      return { row: r, col: dir > 0 ? ok[0] : ok[ok.length - 1] };
    }
  }
  return null;
}

// adjust_selection directions that take the moving end from `from` to `to`.
export function jumpSteps(from, to, len) {
  const steps = [];
  const page = Math.max(1, len);
  let d = to.row - from.row;
  while (Math.abs(d) >= page) {
    steps.push(d > 0 ? "page_down" : "page_up");
    d -= Math.sign(d) * page;
  }
  for (; d !== 0; d -= Math.sign(d)) {
    steps.push(d > 0 ? "down" : "up");
  }
  steps.push("line_start");
  for (let i = 0; i < to.col; i++) {
    steps.push("right");
  }
  return steps;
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
    this.text = null;
    this.prompt = null;
    this.search = null;
    this.message = "";
    this.swallowEnter = false;
    this.input = InputState.new({ placeholder: "search" });
    this.input.on("submit", () => this.submit(true));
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

  // The terminal's text, read once for each burst of keys.
  async loadText(g) {
    if (this.text) {
      return this.text;
    }
    const read = async (args) => {
      try {
        const result = await hc(["read", this.terminal, ...args, "--json"]);
        if (result.code !== 0) {
          return null;
        }
        return JSON.parse(result.stdout).text;
      } catch {
        return null;
      }
    };
    let history = null;
    if (g.history) {
      history = await read(["--lines", String(g.total)]);
    }
    const screen = await read([]);
    this.text = buildText(history, screen, g);
    return this.text;
  }

  // Moves the cursor (or the moving end in select state) to a cell.
  async jump(to, selecting, g) {
    if (!selecting) {
      this.cursor = to;
      this.select(to, "cell");
      await this.follow(to.row, 0);
      return;
    }
    const before = this.selection();
    for (const direction of jumpSteps(this.cursor, to, g.len)) {
      run("terminal.adjust_selection", { terminal: this.terminal, direction });
    }
    await this.readCursor(before);
  }

  async textMove(motion, times, selecting) {
    const g = this.geometry();
    if (!g || !this.cursor) {
      return;
    }
    const text = await this.loadText(g);
    let to = this.cursor;
    for (let i = 0; i < times; i++) {
      if (motion.startsWith("para_")) {
        to = paragraphMotion(text, to, motion);
      } else {
        to = wordMotion(text, to, motion);
      }
    }
    await this.jump(to, selecting, g);
  }

  async find(which, times, selecting) {
    const g = this.geometry();
    if (!this.search || !g || !this.cursor) {
      return;
    }
    const text = await this.loadText(g);
    let dir = this.search.dir === "forward" ? 1 : -1;
    if (which === "reverse") {
      dir = -dir;
    }
    let to = this.cursor;
    for (let i = 0; i < times; i++) {
      const next = findMatch(text, to, this.search.query, dir);
      if (!next) {
        this.message = "Pattern not found: " + this.search.query;
        return;
      }
      to = next;
    }
    await this.jump(to, selecting, g);
  }

  // Enter in the search field: search, then give the keys back to copy mode.
  submit(fromInput) {
    if (!this.prompt) {
      return;
    }
    const query = this.input.value();
    const dir = this.prompt;
    this.prompt = null;
    this.handle.focus();
    if (fromInput) {
      // The same Enter can reach the panel next: do not read it as copy.
      this.swallowEnter = true;
      this.cx.timer?.after(100, () => { this.swallowEnter = false; });
    }
    if (query) {
      this.search = { query, dir };
      this.enqueue([["find", "same", 1, this.state.mode !== "move"]]);
    }
    this.cx.notify();
  }

  async move(motion, times, selecting) {
    if (TEXT.has(motion)) {
      await this.textMove(motion, times, selecting);
      return;
    }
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
    } else if (action === "find") {
      await this.find(...args);
    } else if (action === "prompt") {
      this.prompt = args[0];
      this.input.set_value("");
      this.input.focus();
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
        this.text = null;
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
    if (this.prompt) {
      if (key === "escape") {
        this.prompt = null;
        this.handle.focus();
        cx.notify();
      } else if (key === "enter") {
        this.submit(false);
      }
      return;
    }
    if (key === "enter" && this.swallowEnter) {
      this.swallowEnter = false;
      return;
    }
    this.message = "";
    const { state, actions } = copyKey(this.state, key);
    this.state = state;
    if (actions.some(([action]) => action === "close")) {
      // Quit and copy go first: drop motions that are still waiting.
      this.queue = this.queue.filter(([action]) => action !== "move" && action !== "find");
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
    let title = BADGES[this.state.mode];
    if (this.state.count) {
      title += " " + this.state.count;
    }
    // The prefix panel's keycap.
    const keycap = (key) => div().flex_none().px(5).rounded(4).border_1().border_color(t.border)
      .bg(t.surface).text_size(11).font_semibold().text_color(t.accent).child(key);
    const label = (text) => div().flex_none().child(text);
    let body;
    if (this.prompt) {
      body = [
        keycap(this.prompt === "forward" ? "/" : "?"),
        Input.new(this.input).flex_1().min_w(0).h(26).px(8).rounded(6).border_1().border_color(t.accent)
          .bg(t.background).text_size(12).text_color(t.foreground),
        keycap("Enter"), label("search"), keycap("Esc"), label("cancel"),
      ];
    } else if (this.message) {
      body = [label(this.message).text_color(t.muted)];
    } else {
      const hints = this.state.mode === "move" ? HINTS : SELECTING_HINTS;
      body = hints.map(([keys, text]) => h_flex().flex_none().items_center().gap(6)
        .child(h_flex().flex_none().items_center().gap(3).children(keys.map(keycap)))
        .child(label(text)));
    }
    return h_flex()
      .id("copy-mode")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full()
      .px(14)
      .py(12)
      .items_center()
      .gap(14)
      .rounded(8)
      .bg(t.popover)
      .text_size(12)
      .text_color(t.foreground)
      .child(div().flex_none().font_semibold().child(title))
      .children(body);
  }
}
