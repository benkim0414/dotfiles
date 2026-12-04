import { View, div } from "gpui-kit";
import { props, run, focused, hc, notify, closeOverlay, checking } from "herdr";

// The four vim-nav-* mods differ only in this line: mod.open takes no props,
// and a mod cannot import from another mod's folder.
const DIRECTION = "right";

const VIM = /^(g?(view|l?n?vim?x?)(diff)?|neovim)$/i;
// keys.json syntax, for terminal.send_key.
const KEY = { left: "ctrl-h", down: "ctrl-j", up: "ctrl-k", right: "ctrl-l" };

async function checkedHc(args) {
  const result = await hc(args);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `hc ${args[0]} exited with code ${result.code}`);
  }
  return result.stdout;
}

// Sends the chord to a foreground Vim, or moves pane focus.
// terminal.send_key presses the key at once. hc keys waits for ~3 s of
// quiet, so a chord typed just after other keys arrives late.
async function navigate(direction) {
  const initial = focused();
  const terminal = initial?.terminal;
  if (terminal) {
    const stdout = await checkedHc(["get", terminal, "--json"]);
    const current = focused();
    if (current?.pane !== initial.pane || current?.terminal !== terminal) {
      return;
    }
    const name = JSON.parse(stdout).foreground?.name ?? "";
    if (VIM.test(name)) {
      run("terminal.send_key", { keys: KEY[direction], terminal });
      return;
    }
  }
  run("pane.go", { direction });
}

// Opened by mod.open as an invisible popup, so it works in any layout.
// It navigates once and closes itself.
export default class VimNav extends View {
  init(_props, cx) {
    if (checking()) {
      return;
    }
    const overlay = props().overlay;
    cx.spawn(async () => {
      try {
        await navigate(DIRECTION);
      } catch (error) {
        notify({ title: "Vim navigation failed", body: error?.message ?? String(error), level: "error" });
      } finally {
        closeOverlay(overlay);
      }
    });
  }

  render() {
    return div().size_full();
  }
}
