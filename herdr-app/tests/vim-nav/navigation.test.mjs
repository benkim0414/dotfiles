import { deepStrictEqual, equal } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

const directions = ['left', 'down', 'up', 'right'];
const read = direction => readFileSync(new URL(`../../.config/herdr-app/mods/vim-nav-${direction}/main.js`, import.meta.url), 'utf8');
const directionLine = direction => `const DIRECTION = "${direction}";`;
const terminal = 'machine/t1';
const overlay = 'overlay-1';

function load(direction) {
  const source = read(direction).replace(/^import .*;$/gm, '').replace('export default ', '');
  return new Function('View', 'div', 'props', 'run', 'focused', 'hc', 'notify', 'closeOverlay', 'checking', `${source}\nreturn VimNav;`);
}

async function navigate(direction, replies, {isChecking = false} = {}) {
  const calls = [];
  const moves = [];
  const notices = [];
  const closed = [];
  let focus = {pane: 'pane-a', terminal};
  let task = Promise.resolve();
  const VimNav = load(direction)(class {}, () => ({}),
    () => ({overlay}),
    (command, args) => moves.push([command, args]),
    () => focus,
    async args => {
      calls.push(args);
      const reply = replies.shift();
      if (reply instanceof Error) {
        throw reply;
      }
      if (typeof reply === 'function') {
        return reply(nextFocus => { focus = nextFocus; });
      }
      return reply;
    },
    notice => notices.push(notice),
    id => { closed.push(id); return null; },
    () => isChecking);
  new VimNav().init({}, {spawn: work => { task = work({}); }});
  await task;
  return {calls, moves, notices, closed};
}

const ok = {code: 0, stdout: '', stderr: ''};
const foreground = name => ({...ok, stdout: JSON.stringify({foreground: {name}})});

it('keeps the four mods the same except for the direction', () => {
  const left = read('left');
  for (const direction of directions) {
    const source = read(direction);
    equal(source.split(directionLine(direction)).length, 2, `vim-nav-${direction} sets its direction once`);
    equal(source.replace(directionLine(direction), directionLine('left')), left, `vim-nav-${direction} differs from vim-nav-left`);
  }
});

for (const [direction, chord] of [['left', 'ctrl+h'], ['down', 'ctrl+j'], ['up', 'ctrl+k'], ['right', 'ctrl+l']]) {
  it(`vim-nav-${direction} forwards ${chord} to Vim and moves ${direction} otherwise`, async () => {
    const vim = await navigate(direction, [foreground('nvim'), ok]);
    deepStrictEqual(vim.calls, [['get', terminal, '--json'], ['keys', terminal, chord]]);
    deepStrictEqual(vim.moves, []);
    deepStrictEqual(vim.closed, [overlay]);
    const shell = await navigate(direction, [foreground('zsh')]);
    deepStrictEqual(shell.moves, [['pane.go', {direction}]]);
    deepStrictEqual(shell.closed, [overlay]);
  });
}

for (const name of ['vimdiff', 'gvim', 'nvimdiff', 'lvim', 'neovim']) {
  it(`forwards a chord to foreground ${name}`, async () => {
    const result = await navigate('left', [foreground(name), ok]);
    deepStrictEqual(result.calls, [['get', terminal, '--json'], ['keys', terminal, 'ctrl+h']]);
    deepStrictEqual(result.moves, []);
  });
}

it('moves pane focus for a non-editor', async () => {
  const result = await navigate('right', [foreground('bash')]);
  deepStrictEqual(result.calls, [['get', terminal, '--json']]);
  deepStrictEqual(result.moves, [['pane.go', {direction: 'right'}]]);
});

for (const failure of [
  {name: 'a rejected send', reply: new Error('send rejected'), message: 'send rejected'},
  {name: 'a non-zero send', reply: {code: 1, stdout: '', stderr: 'send failed'}, message: 'send failed'},
  {name: 'a failed foreground lookup', reply: {code: 1, stdout: '', stderr: 'lookup failed'}, message: 'lookup failed', lookup: true},
]) {
  it(`reports ${failure.name} and closes the overlay`, async () => {
    const replies = failure.lookup ? [failure.reply] : [foreground('vim'), failure.reply];
    const result = await navigate('left', replies);
    deepStrictEqual(result.moves, []);
    equal(result.notices.length, 1);
    equal(result.notices[0].level, 'error');
    equal(result.notices[0].body, failure.message);
    deepStrictEqual(result.closed, [overlay]);
  });
}

for (const name of ['vim', 'bash']) {
  it(`drops the chord when focus changes during the ${name} lookup`, async () => {
    const result = await navigate('left', [setFocus => {
      setFocus({pane: 'pane-b', terminal: 'machine/t2'});
      return foreground(name);
    }, ok]);
    deepStrictEqual(result.calls, [['get', terminal, '--json']]);
    deepStrictEqual(result.moves, []);
    deepStrictEqual(result.notices, []);
    deepStrictEqual(result.closed, [overlay]);
  });
}

it('does nothing during herdr-app check', async () => {
  const result = await navigate('left', [], {isChecking: true});
  deepStrictEqual(result, {calls: [], moves: [], notices: [], closed: []});
});
