import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { it, beforeEach } from 'node:test';

const app = new URL('../../.config/herdr-app/', import.meta.url);
let keyDown;
// Any style method returns the element. child/children collect text for the render tests.
const div = () => {
  const el = new Proxy({content: []}, {
    get(target, name) {
      if (name in target) {
        return target[name];
      }
      if (name === 'child') {
        return c => { target.content.push(c); return el; };
      }
      if (name === 'children') {
        return cs => { target.content.push(...cs); return el; };
      }
      if (name === 'on_key_down') {
        return fn => { keyDown = fn; return el; };
      }
      return () => el;
    },
  });
  return el;
};
const textIn = e => typeof e === 'string' ? e : e.content.map(textIn).join(' ');

// A fake terminal: 100 rows of history and screen, 80 columns, a 20-row view at the bottom.
// Herdr applies a command at once (real*) but mods see it a frame later.
const COLS = 80;
let total;
let len;
let alternate;
let cursorAt;
let calls;
let real;
let selection;
let realOffset;
let offset;
let terminal;
let reportsSize;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const STEPS = {
  left: e => ({row: e.row, col: clamp(e.col - 1, 0, COLS - 1)}),
  right: e => ({row: e.row, col: clamp(e.col + 1, 0, COLS - 1)}),
  up: e => ({row: clamp(e.row - 1, 0, total - 1), col: e.col}),
  down: e => ({row: clamp(e.row + 1, 0, total - 1), col: e.col}),
  page_up: e => ({row: clamp(e.row - len, 0, total - 1), col: e.col}),
  page_down: e => ({row: clamp(e.row + len, 0, total - 1), col: e.col}),
  home: () => ({row: 0, col: 0}),
  end: () => ({row: total - 1, col: COLS - 1}),
  line_start: e => ({row: e.row, col: 0}),
  line_end: e => ({row: e.row, col: COLS - 1}),
};
const width = s => s && (Math.abs(s.end.row - s.start.row) * COLS + Math.abs(s.end.col - s.start.col) + 1);
let widest;
const run = (name, args) => {
  calls.push([name, args]);
  if (name === 'terminal.select') {
    const at = args.at === 'cursor' ? cursorAt : args.at;
    const to = args.to ?? at;
    for (const cell of [at, to]) {
      if (cell.row < 0 || cell.row >= total || cell.col < 0 || cell.col >= COLS) {
        throw new Error('select outside the screen and history: ' + JSON.stringify(cell));
      }
    }
    real = {start: {...at}, end: {...to}};
  } else if (name === 'terminal.adjust_selection') {
    real = {start: real.start, end: STEPS[args.direction](real.end)};
  } else if (name === 'terminal.clear_selection') {
    real = null;
  } else if (name === 'terminal.scroll') {
    realOffset = args.to === 'bottom' ? total - len : clamp(realOffset + args.lines, 0, total - len);
  }
  widest = Math.max(widest, width(real) ?? 0);
};
const frame = async () => { selection = real; offset = realOffset; };
const focused = () => ({terminal, selection});
const terminals = () => reportsSize ? [{address: 't1', cols: COLS, rows: len}] : [];
const panes = () => [{terminal: 't1', scroll: alternate ? null : {total, offset, len, from_bottom: total - len - offset}}];
const props = () => ({overlay: 'test-overlay'});
const closeOverlay = id => calls.push(['close', id]);
const theme = () => ({});
const settings = () => ({font_family: 'Test Mono'});
const source = readFileSync(new URL('mods/copy-mode/main.js', app), 'utf8')
  .replace(/^import .*;$/gm, '').replace('export default ', '').replace(/^export function/gm, 'function');
// The terminal's rows as terminalRows gives them: one entry of `lines` per row, padded with
// empty cells to COLS. An entry {text, wrapped} wraps onto the next row.
let lines;
let rowReads;
const terminalRows = (t, from, count) => {
  rowReads.push([from, count]);
  const all = lines ?? Array.from({length: total}, (_, i) => `line ${i}`);
  const rows = all.slice(from, from + count).map(line => {
    const {text, wrapped = false} = typeof line === 'string' ? {text: line} : line;
    // Han characters take two cells, as in a terminal.
    const cells = [...text].map(ch => ({text: ch, wide: /\p{Script=Han}/u.test(ch)}));
    while (cells.length < COLS) {
      cells.push({text: '', wide: false});
    }
    return {cells, wrapped};
  });
  return {total: all.length, rows};
};
let inputValue = '';
let inputHandlers = {};
const InputState = {new: () => ({
  value: () => inputValue,
  set_value: v => { inputValue = v; },
  focus() {},
  on: (event, fn) => { inputHandlers[event] = fn; return true; },
})};
const Input = {new: () => div()};
const [CopyMode, copyKey, target, viewText, wordMotion, paragraphMotion, findMatch, lineEnd] = new Function(
  'View', 'div', 'h_flex', 'run', 'props', 'focused', 'closeOverlay', 'theme', 'terminals', 'panes', 'settings',
  'terminalRows', 'InputState', 'Input',
  `${source}\nreturn [CopyMode, copyKey, target, viewText, wordMotion, paragraphMotion, findMatch, lineEnd];`,
)(class {}, div, div, run, props, focused, closeOverlay, theme, terminals, panes, settings, terminalRows, InputState, Input);
const ctx = {focus_handle: () => ({focus() {}}), stop_propagation() {}, notify() {}, sleep: frame};
let mode;

beforeEach(() => {
  total = 100;
  len = 20;
  alternate = false;
  reportsSize = true;
  cursorAt = {row: 90, col: 4};
  lines = null;
  rowReads = [];
  inputValue = '';
  inputHandlers = {};
});

async function open(id = 't1') {
  calls = [];
  real = null;
  selection = null;
  realOffset = total - len;
  offset = realOffset;
  terminal = id;
  mode = new CopyMode();
  mode.init({}, ctx);
  mode.render();
  await mode.idle;
  calls = [];
  widest = 1;
}

// Sends the keys at once, as fast typing or a held key does, then waits for the queue.
async function send(...keys) {
  for (const keystroke of keys) {
    keyDown({key: keystroke === 'escape' ? 'escape' : keystroke.replace(/^.*-/, ''), keystroke}, ctx);
  }
  await mode.idle;
  await frame();
}

const names = () => calls.map(([name]) => name);
const sel = (r1, c1, r2 = r1, c2 = c1) => ({start: {row: r1, col: c1}, end: {row: r2, col: c2}});

it('starts with a one-cell selection at the program cursor', async () => {
  calls = [];
  terminal = 't1';
  real = null;
  selection = null;
  mode = new CopyMode();
  mode.init({}, ctx);
  await mode.idle;
  assert.deepEqual(calls, [['terminal.select', {terminal: 't1', at: 'cursor', mode: 'cell'}]]);
  assert.deepEqual(selection, sel(90, 4));
});

it('closes at once without touching a terminal when a mod pane has focus', async () => {
  calls = [];
  terminal = null;
  mode = new CopyMode();
  mode.init({}, ctx);
  await mode.idle;
  assert.deepEqual(calls, [['close', 'test-overlay']]);
});

it('moves a one-cell cursor with hjkl and never shows a wider selection', async () => {
  await open();
  await send('k', 'k', 'h');
  assert.deepEqual(selection, sel(88, 3));
  await send('l', 'j');
  assert.deepEqual(selection, sel(89, 4));
  assert.equal(widest, 1);
  assert.ok(!names().includes('terminal.adjust_selection'));
});

it('repeats a motion by its count and resets the count after', async () => {
  await open();
  await send('1', '0', 'k');
  assert.deepEqual(selection, sel(80, 4));
  await send('k');
  assert.deepEqual(selection, sel(79, 4));
});

it('stops at the edges of the screen and history', async () => {
  await open();
  await send('2', '0', 'j', '9', '0', 'l');
  assert.deepEqual(selection, sel(99, 79));
  await send('shift-g', '0');
  assert.deepEqual(selection, sel(99, 0));
});

it('reads 0 without a count as the line start', async () => {
  await open();
  await send('0');
  assert.deepEqual(selection, sel(90, 0));
  // "line 90": the last non-blank cell, not the last column.
  await send('shift-4');
  assert.deepEqual(selection, sel(90, 6));
  await send('^');
  assert.deepEqual(selection, sel(90, 0));
});

it('jumps to the top on gg and to the bottom on G and scrolls the view there', async () => {
  await open();
  await send('g');
  assert.deepEqual(selection, sel(90, 4));
  await send('g');
  assert.deepEqual(selection, sel(0, 0));
  assert.equal(offset, 0);
  await send('shift-g');
  assert.deepEqual(selection, sel(99, 0));
  assert.equal(offset, 80);
  assert.equal(widest, 1);
});

it('scrolls the view with the cursor when it leaves the view', async () => {
  await open();
  await send('1', '0', 'k');
  assert.equal(offset, 80);
  await send('1', '0', 'k');
  assert.deepEqual(selection, sel(70, 4));
  assert.equal(offset, 70);
});

it('moves half a page with Ctrl+U and Ctrl+D and a page with Ctrl+B and Ctrl+F, view and all', async () => {
  await open();
  await send('ctrl-u');
  assert.deepEqual(selection, sel(80, 4));
  assert.equal(offset, 70);
  await send('ctrl-u', 'ctrl-u');
  assert.deepEqual(selection, sel(60, 4));
  assert.equal(offset, 50);
  await send('ctrl-b');
  assert.deepEqual(selection, sel(40, 4));
  assert.equal(offset, 30);
  await send('ctrl-f', 'ctrl-d');
  assert.deepEqual(selection, sel(70, 4));
  assert.equal(offset, 60);
  assert.equal(widest, 1);
});

it('reaches the top of the history with repeated Ctrl+U', async () => {
  await open();
  for (let i = 0; i < 10; i++) {
    await send('ctrl-u');
  }
  assert.deepEqual(selection, sel(0, 4));
  assert.equal(offset, 0);
});

it('uses the screen rows as bounds on the alternate screen and does not scroll', async () => {
  alternate = true;
  cursorAt = {row: 10, col: 4};
  total = len;
  await open();
  await send('2', '0', 'j');
  assert.deepEqual(selection, sel(19, 4));
  await send('g', 'g');
  assert.deepEqual(selection, sel(0, 0));
  assert.ok(!names().includes('terminal.scroll'));
});

it('falls back to adjust_selection when Herdr reports no size', async () => {
  reportsSize = false;
  await open();
  await send('k', 'k');
  assert.deepEqual(selection, sel(88, 4));
  assert.ok(names().includes('terminal.adjust_selection'));
});

it('keeps the anchor in select state, copies, clears and closes on y', async () => {
  await open();
  await send('k', 'v', 'k', 'k', 'l');
  assert.deepEqual(selection, sel(89, 4, 87, 5));
  calls = [];
  await send('y');
  assert.deepEqual(calls, [['terminal.copy', {}], ['terminal.clear_selection', {terminal: 't1'}], ['close', 'test-overlay']]);
});

it('moves half a page in select state', async () => {
  await open();
  await send('v', 'ctrl-u');
  assert.deepEqual(selection, sel(90, 4, 80, 4));
});

it('starts and ends a selection with space like v', async () => {
  await open();
  await send('space', 'k');
  assert.deepEqual(selection, sel(90, 4, 89, 4));
  await send('space');
  assert.deepEqual(selection, sel(89, 4));
});

it('shows COPY and the same keys in move and select state', async () => {
  await open();
  const text = () => textIn(mode.render());
  assert.match(text(), /^COPY h\/j\/k\/l w\/b\/e \{ \} move \/ \? search n\/N repeat v\/space select y\/enter copy q\/esc exit$/);
  const moveText = text();
  // A selection keeps the same hints: the popup cannot grow.
  await send('v');
  assert.equal(text(), moveText);
  await send('v', 'shift-v');
  assert.equal(text(), moveText);
  await send('1', '2');
  assert.match(text(), /^COPY 12 /);
});

it('selects whole lines after V', async () => {
  await open();
  await send('shift-v');
  assert.deepEqual(calls.at(-1), ['terminal.select', {terminal: 't1', at: {row: 90, col: 4}, mode: 'line'}]);
  await send('k');
  assert.deepEqual(selection, sel(90, 4, 89, 4));
});

it('drops the selection back to a cursor when v is pressed again', async () => {
  await open();
  await send('v', 'k', 'v');
  assert.deepEqual(selection, sel(89, 4));
  await send('k');
  assert.deepEqual(selection, sel(88, 4));
});

it('copies the cursor line on Enter in move state', async () => {
  await open();
  await send('k');
  calls = [];
  await send('enter');
  assert.deepEqual(calls, [
    ['terminal.select', {terminal: 't1', at: {row: 89, col: 4}, mode: 'line'}],
    ['terminal.copy', {}],
    ['terminal.clear_selection', {terminal: 't1'}],
    ['close', 'test-overlay'],
  ]);
});

for (const [key, start] of [['q', 'v'], ['escape', 'k'], ['ctrl-c', 'v'], ['ctrl-s', 'v']]) {
  it(`clears the selection and closes without copying on ${key}`, async () => {
    await open();
    await send(start, 'k');
    calls = [];
    await send(key);
    assert.deepEqual(calls, [['terminal.clear_selection', {terminal: 't1'}], ['close', 'test-overlay']]);
  });
}

it('clears a selection on Esc and stays open, as in the TUI', async () => {
  await open();
  await send('v', 'k', 'k');
  await send('escape');
  assert.deepEqual(selection, sel(88, 4));
  assert.ok(!names().includes('close'));
  assert.match(textIn(mode.render()), /^COPY .* q\/esc exit$/);
  await send('escape');
  assert.ok(names().includes('close'));
});

it('returns the view to the bottom on quit after it scrolled', async () => {
  await open();
  await send('g', 'g');
  calls = [];
  await send('q');
  assert.deepEqual(calls, [
    ['terminal.clear_selection', {terminal: 't1'}],
    ['terminal.scroll', {terminal: 't1', to: 'bottom'}],
    ['close', 'test-overlay'],
  ]);
});

it('drops waiting motions when a quit key arrives', async () => {
  await open();
  for (const keystroke of ['k', 'k', 'q']) {
    keyDown({key: keystroke, keystroke}, ctx);
  }
  await mode.idle;
  assert.deepEqual(calls.at(-2), ['terminal.clear_selection', {terminal: 't1'}]);
  assert.deepEqual(calls.at(-1), ['close', 'test-overlay']);
  assert.equal(calls.filter(([name]) => name === 'terminal.select').length, 1);
});

it('ignores unmapped keys', async () => {
  await open();
  await send('x', 'ctrl-a');
  assert.deepEqual(calls, []);
});

it('clears the selection once when Herdr closes the popup', async () => {
  await open();
  await mode.close();
  await mode.close();
  assert.deepEqual(calls, [['terminal.clear_selection', {terminal: 't1'}]]);
  await open();
  await send('q');
  calls = [];
  await mode.close();
  assert.deepEqual(calls, []);
});

it('maps keys to steps and motions to cells without side effects', () => {
  const start = {mode: 'move', count: '', pendingG: false};
  assert.deepEqual(copyKey(start, 'j').actions, [['move', 'down', 1, false]]);
  assert.deepEqual(copyKey({...start, mode: 'cell'}, 'j').actions, [['move', 'down', 1, true]]);
  assert.deepEqual(copyKey({...start, count: '3'}, 'shift-g').actions, [['move', 'bottom', 1, false]]);
  const g = {cols: 80, total: 100, len: 20};
  assert.deepEqual(target({row: 5, col: 5}, 'half_up', 1, g), {row: 0, col: 5});
});

// A text of 100 lines: `text(rows)` puts the given lines at those rows.
const textWith = rows => Array.from({length: 100}, (_, i) => rows[i] ?? `line ${i}`);
const searchFor = async (key, query) => {
  await send(key);
  inputValue = query;
  inputHandlers.submit();
  await mode.idle;
  await frame();
};

it('searches forward with / and backward with ?, and repeats with n and N', async () => {
  lines = textWith({50: 'abc needle', 95: 'xx needle'});
  await open();
  await send('/');
  assert.equal(mode.prompt, 'forward');
  assert.match(textIn(mode.render()), /^COPY \/ /);
  inputValue = 'Needle';
  inputHandlers.submit();
  await mode.idle;
  await frame();
  assert.match(textIn(mode.render()), /Pattern not found: Needle/);
  // The current match shows as a selection, like tmux's current-match style.
  await searchFor('/', 'needle');
  assert.deepEqual(selection, sel(95, 3, 95, 8));
  await send('n');
  assert.deepEqual(selection, sel(50, 4, 50, 9));
  await send('shift-n');
  assert.deepEqual(selection, sel(95, 3, 95, 8));
  await searchFor('shift-/', 'needle');
  assert.deepEqual(selection, sel(50, 4, 50, 9));
  assert.equal(offset, 50);
  assert.equal(widest, 6);
  // The cursor stays on the first character: the next motion starts there.
  await send('l');
  assert.deepEqual(selection, sel(50, 5));
  await searchFor('/', 'needle');
  await send('v');
  assert.deepEqual(selection, sel(95, 3));
});

it('shows the whole match for wide characters and matched case', async () => {
  lines = textWith({95: 'a 漢字b'});
  await open();
  await searchFor('/', '字B');
  assert.match(textIn(mode.render()), /Pattern not found/);
  await searchFor('/', '字b');
  assert.deepEqual(selection, sel(95, 4, 95, 6));
});

it('reads the Enter that ends a search as search, not copy', async () => {
  lines = textWith({95: 'needle'});
  await open();
  await searchFor('/', 'needle');
  await send('enter');
  assert.ok(!names().includes('terminal.copy'));
  assert.deepEqual(selection, sel(95, 0, 95, 5));
});

it('lets typed keys reach the search field', async () => {
  await open();
  await send('/');
  let stopped = 0;
  const typing = {...ctx, stop_propagation() { stopped++; }};
  for (const keystroke of ['n', 'shift-n', 'q', 'y', 'space', 'backspace']) {
    keyDown({key: keystroke.replace(/^.*-/, ''), keystroke}, typing);
  }
  assert.equal(stopped, 0);
  assert.equal(mode.prompt, 'forward');
  assert.ok(!names().includes('close'));
  keyDown({key: 'escape', keystroke: 'escape'}, typing);
  assert.equal(stopped, 1);
  assert.equal(mode.prompt, null);
});

it('cancels the search field with Esc and stays in copy mode', async () => {
  await open();
  await send('/');
  await send('escape');
  assert.equal(mode.prompt, null);
  assert.ok(!names().includes('close'));
  await send('k');
  assert.deepEqual(selection, sel(89, 4));
});

it('keeps the anchor when a search moves the end in select state', async () => {
  lines = textWith({70: 'needle'});
  await open();
  await send('v');
  await searchFor('shift-/', 'needle');
  assert.deepEqual(selection, sel(90, 4, 70, 0));
});

it('moves by blank-separated WORDs with W, B and E, as in tmux', async () => {
  lines = textWith({90: 'one two.three, four', 91: '', 92: 'x.y'});
  cursorAt = {row: 90, col: 0};
  await open();
  await send('shift-w');
  assert.deepEqual(selection, sel(90, 4));
  await send('shift-e');
  assert.deepEqual(selection, sel(90, 13));
  await send('shift-w');
  assert.deepEqual(selection, sel(90, 15));
  await send('shift-w');
  assert.deepEqual(selection, sel(91, 0));
  await send('shift-w');
  assert.deepEqual(selection, sel(92, 0));
  await send('shift-e');
  assert.deepEqual(selection, sel(92, 2));
  await send('2', 'shift-b');
  assert.deepEqual(selection, sel(91, 0));
  await send('shift-b');
  assert.deepEqual(selection, sel(90, 15));
  await send('shift-b');
  assert.deepEqual(selection, sel(90, 4));
  // The keystroke can also come as the upper-case letter.
  await send('W');
  assert.deepEqual(selection, sel(90, 15));
  await send('B', 'E');
  assert.deepEqual(selection, sel(90, 13));
});

it('moves by words and paragraphs with w, b, e, { and }', async () => {
  lines = textWith({90: 'one two.three', 91: '', 92: 'four'});
  cursorAt = {row: 90, col: 0};
  await open();
  await send('w');
  assert.deepEqual(selection, sel(90, 4));
  await send('w');
  assert.deepEqual(selection, sel(90, 7));
  await send('e');
  assert.deepEqual(selection, sel(90, 12));
  await send('w');
  assert.deepEqual(selection, sel(91, 0));
  await send('2', 'b');
  assert.deepEqual(selection, sel(90, 7));
  await send('shift-]');
  assert.deepEqual(selection, sel(91, 0));
  await send('{');
  assert.deepEqual(selection, sel(0, 0));
  assert.equal(widest, 1);
});

it('sets the moving end of a selection with one terminal.select to the word target', async () => {
  lines = textWith({90: 'After the restart, open'});
  cursorAt = {row: 90, col: 0};
  await open();
  await send('v');
  calls = [];
  await send('e');
  assert.deepEqual(selection, sel(90, 0, 90, 4));
  await send('w');
  assert.deepEqual(selection, sel(90, 0, 90, 6));
  await send('b');
  assert.deepEqual(selection, sel(90, 0, 90, 0));
  assert.ok(!names().includes('terminal.adjust_selection'));
  assert.deepEqual(calls.filter(([name]) => name === 'terminal.select').map(([, a]) => [a.at, a.to, a.mode]), [
    [{row: 90, col: 0}, {row: 90, col: 4}, 'cell'],
    [{row: 90, col: 0}, {row: 90, col: 6}, 'cell'],
    [{row: 90, col: 0}, {row: 90, col: 0}, 'cell'],
  ]);
  await send('v', 'shift-v', 'w');
  assert.equal(calls.at(-1)[1].mode, 'line');
});

it('moves by words on a row past the first block of 128 rows', async () => {
  total = 300;
  lines = Array.from({length: total}, (_, i) => i === 290 ? 'alpha beta, gamma' : `line ${i}`);
  cursorAt = {row: 290, col: 0};
  await open();
  await send('w');
  assert.deepEqual(selection, sel(290, 6));
  await send('e');
  assert.deepEqual(selection, sel(290, 9));
  await send('w');
  assert.deepEqual(selection, sel(290, 10));
  await send('w');
  assert.deepEqual(selection, sel(290, 12));
  await send('b');
  assert.deepEqual(selection, sel(290, 10));
  // Each key reads only the block that holds row 290, besides the size read.
  assert.deepEqual(new Set(rowReads.filter(([, count]) => count).map(String)), new Set(['256,44']));
});

it('reads terminalRows cells as blanks, wide characters and wrapped rows', () => {
  const reads = [];
  const read = (from, count) => {
    reads.push(from);
    const rows = Array.from({length: count}, (_, i) => ({
      cells: from + i === 200
        ? [{text: '한', wide: true}, {text: 'x', wide: false}, {text: '', wide: false}, {text: 'y', wide: false}]
        : [{text: 'a', wide: false}],
      wrapped: from + i === 199,
    }));
    return {total: 300, rows};
  };
  const text = viewText(read, 300);
  assert.deepEqual(text.cells(200), ['한', '', 'x', ' ', 'y']);
  assert.equal(text.wrapped(199), true);
  assert.equal(text.wrapped(200), false);
  text.cells(201);
  assert.deepEqual(reads, [128]);
  assert.deepEqual(text.cells(300), []);
  assert.deepEqual(wordMotion(text, {row: 200, col: 0}, 'word_next'), {row: 200, col: 4});
  // Row 199 wraps onto row 200: its 'a' and '한x' are one word.
  assert.deepEqual(wordMotion(text, {row: 200, col: 4}, 'word_back'), {row: 199, col: 0});
  assert.deepEqual(findMatch(text, {row: 200, col: 0}, 'y', 1), {row: 200, col: 4});
  const none = viewText(() => null, 10);
  assert.deepEqual(none.cells(3), []);
  assert.equal(none.wrapped(3), false);
});

it('moves to the last non-blank cell of the line with $, not the last column', async () => {
  lines = textWith({88: 'abc   ', 89: '', 90: {text: 'x'.repeat(80), wrapped: true}, 91: 'tail  '});
  cursorAt = {row: 88, col: 0};
  await open();
  await send('$');
  assert.deepEqual(selection, sel(88, 2));
  // An empty row goes to column 0.
  await send('j', '$');
  assert.deepEqual(selection, sel(89, 0));
  // A wrapped line: $ follows the wrap to the end of the logical line.
  await send('j', '0', '$');
  assert.deepEqual(selection, sel(91, 3));
  // A count does not repeat $.
  await send('k', '0', '3', '$');
  assert.deepEqual(selection, sel(91, 3));
  assert.equal(widest, 1);
  assert.ok(!names().includes('terminal.adjust_selection'));
});

it('sets the moving end of a selection with one terminal.select to the line end on $', async () => {
  lines = textWith({90: 'open the door   '});
  cursorAt = {row: 90, col: 5};
  await open();
  await send('v');
  calls = [];
  await send('$');
  assert.deepEqual(selection, sel(90, 5, 90, 12));
  assert.ok(!names().includes('terminal.adjust_selection'));
  assert.deepEqual(calls.filter(([name]) => name === 'terminal.select').map(([, a]) => [a.at, a.to, a.mode]), [
    [{row: 90, col: 5}, {row: 90, col: 12}, 'cell'],
  ]);
});

it('ends $ on the first cell of a wide character', () => {
  const read = (from, count) => ({total: 2, rows: [
    {cells: [{text: 'a', wide: false}, {text: '한', wide: true}, {text: '', wide: false}], wrapped: false},
    {cells: [], wrapped: false},
  ].slice(from, from + count)});
  const text = viewText(read, 2);
  assert.deepEqual(lineEnd(text, {row: 0, col: 0}), {row: 0, col: 1});
  assert.deepEqual(lineEnd(text, {row: 1, col: 0}), {row: 1, col: 0});
});
