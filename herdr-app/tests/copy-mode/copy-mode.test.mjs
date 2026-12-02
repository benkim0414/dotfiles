import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { it } from 'node:test';

const app = new URL('../../.config/herdr-app/', import.meta.url);
let keyDown;
const div = () => {
  const el = {};
  for (const name of [
    'flex_none', 'px', 'rounded', 'border_1', 'border_color', 'bg', 'text_size', 'font_semibold',
    'text_color', 'child', 'children', 'id', 'track_focus', 'w_full', 'h_full', 'items_center',
    'justify_between', 'gap',
  ]) {
    el[name] = () => el;
  }
  el.on_key_down = fn => { keyDown = fn; return el; };
  return el;
};

// A fake terminal: 100 rows of history, 80 columns, program cursor at row 90, col 4.
const ROWS = 100;
const COLS = 80;
const CURSOR = {row: 90, col: 4};
let calls;
let selection;
let terminal;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const STEPS = {
  left: e => ({row: e.row, col: clamp(e.col - 1, 0, COLS - 1)}),
  right: e => ({row: e.row, col: clamp(e.col + 1, 0, COLS - 1)}),
  up: e => ({row: clamp(e.row - 1, 0, ROWS - 1), col: e.col}),
  down: e => ({row: clamp(e.row + 1, 0, ROWS - 1), col: e.col}),
  page_up: e => ({row: clamp(e.row - 20, 0, ROWS - 1), col: e.col}),
  page_down: e => ({row: clamp(e.row + 20, 0, ROWS - 1), col: e.col}),
  home: () => ({row: 0, col: 0}),
  end: () => ({row: ROWS - 1, col: COLS - 1}),
  line_start: e => ({row: e.row, col: 0}),
  line_end: e => ({row: e.row, col: COLS - 1}),
};
const run = (name, args) => {
  calls.push([name, args]);
  if (name === 'terminal.select') {
    const at = args.at === 'cursor' ? CURSOR : args.at;
    selection = {start: {...at}, end: {...at}};
  } else if (name === 'terminal.adjust_selection') {
    selection = {start: selection.start, end: STEPS[args.direction](selection.end)};
  } else if (name === 'terminal.clear_selection') {
    selection = null;
  }
};
const focused = () => ({terminal, selection});
const props = () => ({overlay: 'test-overlay'});
const closeOverlay = id => calls.push(['close', id]);
const theme = () => ({});
const source = readFileSync(new URL('mods/copy-mode/main.js', app), 'utf8')
  .replace(/^import .*;$/gm, '').replace('export default ', '').replace(/^export function/gm, 'function');
const [CopyMode, copyKey] = new Function('View', 'div', 'h_flex', 'run', 'props', 'focused', 'closeOverlay', 'theme',
  `${source}\nreturn [CopyMode, copyKey];`)(class {}, div, div, run, props, focused, closeOverlay, theme);
const ctx = {focus_handle: () => ({focus() {}}), stop_propagation() {}, notify() {}};
let mode;

function open(id = 't1') {
  calls = [];
  selection = null;
  terminal = id;
  mode = new CopyMode();
  mode.init({}, ctx);
  mode.render();
}

function send(...keys) {
  for (const keystroke of keys) {
    keyDown({key: keystroke === 'escape' ? 'escape' : keystroke.replace(/^.*-/, ''), keystroke}, ctx);
  }
}

const names = () => calls.map(([name]) => name);
const sel = (r1, c1, r2 = r1, c2 = c1) => ({start: {row: r1, col: c1}, end: {row: r2, col: c2}});

it('starts with a one-cell selection at the program cursor', () => {
  open();
  assert.deepEqual(calls, [['terminal.select', {terminal: 't1', at: 'cursor', mode: 'cell'}]]);
  assert.deepEqual(selection, sel(90, 4));
});

it('closes at once without touching a terminal when a mod pane has focus', () => {
  open(null);
  assert.deepEqual(calls, [['close', 'test-overlay']]);
  send('j', 'q');
  assert.deepEqual(calls, [['close', 'test-overlay']]);
});

it('moves a one-cell cursor with hjkl before a selection starts', () => {
  open();
  send('k', 'k', 'h');
  assert.deepEqual(selection, sel(88, 3));
  send('l', 'j');
  assert.deepEqual(selection, sel(89, 4));
});

it('repeats a motion by its count and resets the count after', () => {
  open();
  send('1', '0', 'k');
  assert.deepEqual(selection, sel(80, 4));
  send('k');
  assert.deepEqual(selection, sel(79, 4));
});

it('reads 0 without a count as the line start', () => {
  open();
  send('0');
  assert.deepEqual(selection, sel(90, 0));
  send('shift-4');
  assert.deepEqual(selection, sel(90, COLS - 1));
  send('^');
  assert.deepEqual(selection, sel(90, 0));
});

it('jumps to the top on gg and to the bottom on G', () => {
  open();
  send('g');
  assert.deepEqual(selection, sel(90, 4));
  send('g');
  assert.deepEqual(selection, sel(0, 0));
  send('shift-g');
  assert.deepEqual(selection, sel(ROWS - 1, COLS - 1));
});

it('pages with Ctrl+U and Ctrl+D', () => {
  open();
  send('ctrl-u');
  assert.deepEqual(selection, sel(70, 4));
  send('ctrl-d');
  assert.deepEqual(selection, sel(90, 4));
});

it('keeps the anchor in select state, copies, clears and closes on y', () => {
  open();
  send('k', 'v', 'k', 'k', 'l');
  assert.deepEqual(selection, sel(89, 4, 87, 5));
  calls = [];
  send('y');
  assert.deepEqual(calls, [['terminal.copy', {}], ['terminal.clear_selection', {terminal: 't1'}], ['close', 'test-overlay']]);
});

it('selects whole lines after V', () => {
  open();
  send('shift-v');
  assert.deepEqual(calls.at(-1), ['terminal.select', {terminal: 't1', at: {row: 90, col: 4}, mode: 'line'}]);
  send('k');
  assert.deepEqual(selection.start, {row: 90, col: 4});
  assert.deepEqual(selection.end, {row: 89, col: 4});
});

it('drops the selection back to a cursor when v is pressed again', () => {
  open();
  send('v', 'k', 'v');
  assert.deepEqual(selection, sel(89, 4));
  send('k');
  assert.deepEqual(selection, sel(88, 4));
});

it('copies the cursor line on Enter in move state', () => {
  open();
  send('k');
  calls = [];
  send('enter');
  assert.deepEqual(calls, [
    ['terminal.select', {terminal: 't1', at: {row: 89, col: 4}, mode: 'line'}],
    ['terminal.copy', {}],
    ['terminal.clear_selection', {terminal: 't1'}],
    ['close', 'test-overlay'],
  ]);
});

for (const key of ['q', 'escape', 'ctrl-c', 'ctrl-s']) {
  it(`clears the selection and closes without copying on ${key}`, () => {
    open();
    send('v', 'k');
    calls = [];
    send(key);
    assert.deepEqual(calls, [['terminal.clear_selection', {terminal: 't1'}], ['close', 'test-overlay']]);
  });
}

it('ignores unmapped keys', () => {
  open();
  calls = [];
  send('x', 'ctrl-a');
  assert.deepEqual(calls, []);
});

it('clears the selection once when Herdr closes the popup', async () => {
  open();
  calls = [];
  await mode.close();
  await mode.close();
  assert.deepEqual(calls, [['terminal.clear_selection', {terminal: 't1'}]]);
  open();
  send('q');
  calls = [];
  await mode.close();
  assert.deepEqual(calls, []);
});

it('maps keys to actions without side effects', () => {
  const start = {mode: 'move', count: '', pendingG: false};
  assert.deepEqual(copyKey(start, 'j').actions, [['adjust', 'down'], ['collapse']]);
  assert.deepEqual(copyKey({...start, mode: 'cell'}, 'j').actions, [['adjust', 'down']]);
  assert.deepEqual(copyKey({...start, count: '3'}, 'shift-g').actions, [['adjust', 'end'], ['collapse']]);
});
