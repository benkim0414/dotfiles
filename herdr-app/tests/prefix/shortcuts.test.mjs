import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { it } from 'node:test';

const app = new URL('../../.config/herdr-app/', import.meta.url);
const calls = [];
let keyDown;
let keycaps;
let dimText;
let prefix;
const div = () => {
  const el = { content: [] };
  for (const name of [
    'p', 'py', 'bg', 'track_focus', 'id', 'size_full', 'min_h', 'flex_1', 'px', 'items_center',
    'justify_between', 'gap', 'rounded', 'text_size', 'font_semibold', 'font_medium',
    'h', 'overflow_y_scrollbar', 'w', 'cursor_pointer', 'hover', 'on_click',
  ]) {
    el[name] = () => el;
  }
  let color;
  el.text_color = name => { color = name; return el; };
  el.child = text => {
    el.content.push(text);
    if (typeof text === 'string') {
      if (color === 'accent') {
        keycaps.push(text);
      } else if (color === 'dim') {
        dimText.push(text);
      }
    }
    return el;
  };
  el.children = children => { el.content.push(...children); return el; };
  el.on_key_down = fn => { keyDown = fn; return el; };
  el.when = (condition, fn) => (condition ? fn(el) : el);
  return el;
};
const theme = () => ({accent: 'accent', dim: 'dim', foreground: 'foreground', popover: 'popover', hover: 'hover'});
const props = () => ({overlay: 'test-overlay'});
const closeOverlay = id => calls.push(['close', id]);
let activeSpace;
const run = (...args) => {
  calls.push(args);
  if (args[0] === 'space.select') {
    activeSpace = args[1].id;
  }
};
const spaces = () => [{id: 'space-a'}, {id: 'space-b'}, {id: 'space-c'}];
const agents = () => [{address: 'agent-a'}, {address: 'agent-b'}, {address: 'agent-c'}];
const focused = () => ({space: activeSpace, tab: 'tab-a', pane: 'pane-a'});
const panes = () => [{tab: 'tab-a', pane: 'pane-a'}, {tab: 'tab-b', pane: 'pane-b'}, {tab: 'tab-a', pane: 'pane-c'}, {tab: 'tab-a', pane: 'pane-d'}];
const state = new Map();
let sidebar;
let platform = 'linux';
const layout = () => {
  const children = [];
  if (sidebar) {
    children.push(sidebar);
  }
  return {id: 'root', children};
};
const window = () => ({platform});
const shared = key => state.get(key);
const setShared = (key, value) => state.set(key, value);
const source = readFileSync(new URL('mods/prefix/main.js', app), 'utf8')
  .replace(/^import .*;$/gm, '').replace('export default ', '');
const openOverlay = spec => calls.push(['openOverlay', spec]);
const Prefix = new Function('View', 'div', 'v_flex', 'h_flex', 'theme', 'props', 'closeOverlay', 'openOverlay', 'run', 'spaces', 'focused', 'panes', 'layout', 'window', 'shared', 'setShared', 'agents', `${source}\nreturn Prefix;`)(class {}, div, div, div, theme, props, closeOverlay, openOverlay, run, spaces, focused, panes, layout, window, shared, setShared, agents);
const ctx = {focus_handle: () => ({focus() {}}), stop_propagation() {}, notify() {}};
function renderKeys() {
  keycaps = [];
  dimText = [];
  prefix.render();
  return keycaps;
}

function press(key, keystroke = key) {
  calls.length = 0;
  activeSpace = 'space-a';
  prefix = new Prefix();
  prefix.init({}, ctx);
  renderKeys();
  keyDown({key, keystroke}, ctx);
}

it('creates a space on prefix Shift+N', () => {
  press('n', 'shift-n');
  assert.deepEqual(calls, [['close', 'test-overlay'], ['space.new', {}]]);
});

it('shows the prefix keys by case, with the Shift glyph only on Shift+Tab', () => {
  press('unmapped');
  assert.deepEqual(renderKeys(), [
    'N', 'w', 'W', 'D',
    'a',
    'c', 'n / p', '1–9', 'T', 'X',
    's / v', 'h / j / k / l', 'Tab / ⇧ Tab', 'x', 'z', 'g',
    '[',
    'b', ',', '?',
  ]);
});

it('groups the prefix commands under the Keybinds headings', () => {
  press('unmapped');
  renderKeys();
  assert.deepEqual(dimText, ['(waiting for a key)', 'Esc', 'spaces', 'agents', 'tabs', 'panes', 'terminal', 'window']);
});

it('shows macOS glyphs on macOS', () => {
  platform = 'macos';
  try {
    press('unmapped');
    const keys = renderKeys();
    assert.equal(keys[0], 'N');
    assert.ok(keys.includes('Tab / ⇧Tab'));
  } finally {
    platform = 'linux';
  }
});

function textIn(element) {
  if (typeof element === 'string') {
    return [element];
  }
  return element.content.flatMap(textIn);
}

it('places keys before their command labels in the popup', () => {
  press('unmapped');
  const content = textIn(prefix.render()).join(' ');
  assert.match(content, /^Prefix \(waiting for a key\) Esc/);
  assert.match(content, /spaces N space new w space browse W space rename/);
  assert.match(content, /agents a agent browse tabs/);
  assert.match(content, /n \/ p tab next \/ prev/);
  assert.match(content, /s \/ v pane split down \/ right h \/ j \/ k \/ l pane go left \/ down \/ up \/ right Tab \/ ⇧ Tab pane next \/ prev/);
  assert.match(content, /terminal \[ copy mode window b sidebar rail , app settings \? app help$/);
});

it('shows the space navigation commands after w', () => {
  press('w');
  assert.deepEqual(renderKeys(), ['1–9', 'j / k', 'n / p', 'gg / G', '/', 'Enter']);
  assert.match(textIn(prefix.render()).join(' '), /j \/ k space next \/ prev n \/ p space next \/ prev gg \/ G space first \/ last/);
});

it('shows the repeatable navigation commands after g', () => {
  press('g');
  assert.deepEqual(renderKeys(), ['n / p', 'h / j / k / l', '← / ↓ / ↑ / →']);
  assert.deepEqual(dimText, ['Esc', 'spaces', 'panes']);
  assert.match(textIn(prefix.render()).join(' '), /spaces n \/ p space next \/ prev panes h \/ j \/ k \/ l pane go left \/ down \/ up \/ right ← \/ ↓ \/ ↑ \/ → pane go left \/ down \/ up \/ right$/);
});

it('dismisses the overlay without running an action for unmapped n chords', () => {
  for (const chord of ['alt-shift-n', 'ctrl-shift-n']) {
    press('n', chord);
    assert.deepEqual(calls, [['close', 'test-overlay']]);
  }
});

it('opens copy mode on prefix [ at the bottom center of the window', () => {
  globalThis.window = {viewport_size: () => ({width: 2000, height: 1000})};
  try {
    for (const chord of ['[', 'bracketleft']) {
      press('[', chord);
      assert.deepEqual(calls, [['close', 'test-overlay'], ['openOverlay', {
        mod: 'copy-mode', kind: 'popup', width: 704, height: 48, at: {x: 648, y: 912},
      }]]);
    }
  } finally {
    delete globalThis.window;
  }
  // Without a window size, open it where its mod.json says.
  press('[');
  assert.deepEqual(calls, [['close', 'test-overlay'], ['mod.open', {name: 'copy-mode'}]]);
});

it('splits down on prefix s and right on prefix v', () => {
  for (const [key, direction] of [['s', 'down'], ['v', 'right']]) {
    press(key);
    assert.deepEqual(calls, [['close', 'test-overlay'], ['pane.split', {direction}]]);
  }
});

it('dismisses the overlay without splitting on prefix minus', () => {
  for (const chord of ['-', 'minus']) {
    press('-', chord);
    assert.deepEqual(calls, [['close', 'test-overlay']]);
  }
});

const aliases = {
  c: ['tab.new', {}], n: ['tab.next', {}], p: ['tab.prev', {}],
  'shift-t': ['tab.rename', {}], 'shift-x': ['tab.close', {}],
  'shift-w': ['space.rename', {}],
  'shift-d': ['space.close', {}], x: ['pane.close', {}], z: ['pane.zoom', {}],
  '?': ['app.help', {}], 'shift-/': ['app.help', {}], 'shift-?': ['app.help', {}],
  tab: ['pane.focus', {pane: 'pane-c'}], 'shift-tab': ['pane.focus', {pane: 'pane-d'}],
};
for (const [chord, action] of Object.entries(aliases)) {
  it(`runs ${action[0]} on prefix ${chord}`, () => {
    press(chord.replace(/^shift-/, ''), chord);
    assert.deepEqual(calls, [['close', 'test-overlay'], action]);
  });
}

it('selects only tabs 1 through 9 with prefix digits', () => {
  for (let index = 1; index <= 9; index++) {
    press(String(index));
    assert.deepEqual(calls, [['close', 'test-overlay'], ['tab.select', {index}]]);
  }
  press('0');
  assert.deepEqual(calls, [['close', 'test-overlay']]);
});

function send(key, keystroke = key, is_held = false) {
  keyDown({key, keystroke, is_held}, ctx);
}

it('jumps directly to a space by number on prefix w', () => {
  press('w');
  assert.deepEqual(calls, []);
  send('2');
  assert.deepEqual(calls, [['close', 'test-overlay'], ['space.select', {id: 'space-b'}]]);
});

it('keeps space mode open when a digit has no matching space', () => {
  press('w');
  send('0');
  send('9');
  send('2', 'alt-2');
  assert.deepEqual(calls, []);
  send('escape');
  assert.deepEqual(calls, [['close', 'test-overlay']]);
});

it('opens the original picker on prefix w then slash', () => {
  press('w');
  send('/');
  assert.deepEqual(calls, [['close', 'test-overlay'], ['mod.open', {name: 'picker'}]]);
});

it('steps through spaces with j and k without wrapping or closing', () => {
  press('w');
  send('k');
  for (const key of ['j', 'k']) {
    send(key);
    send(key, key, true);
    send(key, key, true);
  }
  assert.deepEqual(calls, ['space-b', 'space-c', 'space-b', 'space-a'].map(id => ['space.select', {id}]));
});

it('steps through spaces with n and p after prefix w', () => {
  press('w');
  send('p');
  send('n');
  send('n', 'n', true);
  send('n', 'n', true);
  send('p');
  send('p', 'p', true);
  assert.deepEqual(calls, ['space-b', 'space-c', 'space-b', 'space-a'].map(id => ['space.select', {id}]));
  send('escape');
  assert.deepEqual(calls.at(-1), ['close', 'test-overlay']);
});

it('confirms the current space with Enter without selecting it again', () => {
  for (const previous of ['k', 'p']) {
    press('w');
    send('j');
    send('n');
    send(previous);
    send('enter', 'shift-enter');
    assert.equal(calls.length, 3);
    send('enter');
    assert.equal(activeSpace, 'space-b');
    assert.deepEqual(calls, [
      ['space.select', {id: 'space-b'}],
      ['space.select', {id: 'space-c'}],
      ['space.select', {id: 'space-b'}],
      ['close', 'test-overlay'],
    ]);
  }
});

it('jumps to the bottom on Shift+G and to the top on gg', () => {
  press('w');
  send('g', 'shift-g');
  assert.deepEqual(calls, [['space.select', {id: 'space-c'}]]);
  send('g');
  assert.equal(calls.length, 1);
  send('g');
  assert.deepEqual(calls[1], ['space.select', {id: 'space-a'}]);
});

it('requires consecutive unmodified g presses to jump to the top', () => {
  press('w');
  send('j');
  send('g');
  send('g', 'ctrl-g');
  send('g');
  assert.deepEqual(calls, [['space.select', {id: 'space-b'}]]);
  send('g');
  assert.deepEqual(calls[1], ['space.select', {id: 'space-a'}]);
  send('g');
  assert.equal(calls.length, 2);
});

it('ignores held g events until a second distinct g press in space mode', () => {
  press('w');
  send('j');
  send('g');
  send('g', 'g', true);
  send('g', 'g', true);
  assert.deepEqual(calls, [['space.select', {id: 'space-b'}]]);
  send('g');
  assert.deepEqual(calls, [['space.select', {id: 'space-b'}], ['space.select', {id: 'space-a'}]]);
});

it('shows the agent navigation commands after a', () => {
  press('a');
  assert.deepEqual(renderKeys(), ['1–9', 'j / k', 'n / p', 'gg / G', '/', 'Enter']);
  assert.deepEqual(dimText, ['Esc', 'agents']);
  assert.match(textIn(prefix.render()).join(' '), /^Agent navigation Esc agents 1–9 agent select 1–9 j \/ k agent next \/ prev n \/ p agent next \/ prev gg \/ G agent first \/ last \/ picker open Enter confirm$/);
});

it('jumps directly to an agent by number on prefix a', () => {
  press('a');
  assert.deepEqual(calls, []);
  send('3');
  assert.deepEqual(calls, [['close', 'test-overlay'], ['agent.select', {index: 3}]]);
});

it('keeps agent mode open when a digit has no matching agent', () => {
  press('a');
  send('0');
  send('4');
  send('2', 'alt-2');
  assert.deepEqual(calls, []);
  send('escape');
  assert.deepEqual(calls, [['close', 'test-overlay']]);
});

it('opens the original picker on prefix a then slash', () => {
  press('a');
  send('/');
  assert.deepEqual(calls, [['close', 'test-overlay'], ['mod.open', {name: 'picker'}]]);
});

it('steps through agents in sidebar order with j/k and n/p without closing', () => {
  press('a');
  for (const key of ['j', 'k', 'n', 'p']) {
    send(key);
  }
  send('j', 'j', true);
  assert.deepEqual(calls, ['agent.next', 'agent.prev', 'agent.next', 'agent.prev', 'agent.next'].map(name => [name, {}]));
  send('enter');
  assert.deepEqual(calls.at(-1), ['close', 'test-overlay']);
  assert.equal(calls.length, 6);
});

it('jumps to the last agent on Shift+G and the first on gg', () => {
  press('a');
  send('g', 'shift-g');
  assert.deepEqual(calls, [['agent.select', {index: 3}]]);
  send('g');
  send('g', 'g', true);
  assert.equal(calls.length, 1);
  send('g');
  assert.deepEqual(calls[1], ['agent.select', {index: 1}]);
});

it('switches spaces with n and p in navigation mode without closing the overlay', () => {
  press('g');
  send('n');
  send('p');
  assert.deepEqual(calls, [['space.select', {id: 'space-b'}], ['space.select', {id: 'space-a'}]]);
});

it('moves between panes with h/j/k/l and arrows in navigation mode', () => {
  press('g');
  for (const key of ['h', 'j', 'k', 'l', 'left', 'down', 'up', 'right']) {
    send(key);
  }
  assert.deepEqual(calls, ['left', 'down', 'up', 'right', 'left', 'down', 'up', 'right']
    .map(direction => ['pane.go', {direction}]));
});

it('collapses the sidebar to a rail and restores its previous width on prefix b', () => {
  for (const [os, rail] of [['linux', 44], ['macos', 76]]) {
    platform = os;
    sidebar = {id: 'sidebar', size: {px: 315}};
    press('b');
    assert.deepEqual(calls, [['close', 'test-overlay'], ['layout.resize', {id: 'sidebar', px: rail}]]);
    assert.equal(shared('sidebar.collapsed'), true);
    sidebar.size.px = rail;
    press('b');
    assert.deepEqual(calls, [['close', 'test-overlay'], ['layout.resize', {id: 'sidebar', px: 315}]]);
    assert.equal(shared('sidebar.collapsed'), false);
  }
});

it('leaves layouts without a sidebar unchanged on prefix b', () => {
  sidebar = null;
  press('b');
  assert.deepEqual(calls, [['close', 'test-overlay']]);
});
