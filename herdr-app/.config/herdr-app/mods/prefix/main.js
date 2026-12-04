// The shared Ctrl+S keymap. Use the full keystroke so n and Shift+N differ.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, props, focused, closeOverlay, openOverlay, theme, spaces, agents, panes, layout, window, shared, setShared } from "herdr";

const ACTIONS = {
  "shift-n": ["space.new", {}],
  "shift-w": ["space.rename", {}],
  "shift-d": ["space.close", {}],
  c: ["tab.new", {}],
  n: ["tab.next", {}],
  p: ["tab.prev", {}],
  "shift-t": ["tab.rename", {}],
  "shift-x": ["tab.close", {}],
  s: ["pane.split", { direction: "down" }],
  v: ["pane.split", { direction: "right" }],
  h: ["pane.go", { direction: "left" }],
  j: ["pane.go", { direction: "down" }],
  k: ["pane.go", { direction: "up" }],
  l: ["pane.go", { direction: "right" }],
  x: ["pane.close", {}],
  z: ["pane.zoom", {}],
  ",": ["app.settings", {}],
  comma: ["app.settings", {}],
  "?": ["app.help", {}],
  "shift-/": ["app.help", {}],
  "shift-?": ["app.help", {}],
};

const SUBMODES = { w: "spaces", a: "agents", g: "navigate" };
const DIRECTIONS = { h: "left", j: "down", k: "up", l: "right", left: "left", down: "down", up: "up", right: "right" };
const SPACE_STEPS = { j: 1, n: 1, k: -1, p: -1 };
// agent.next/prev/select follow the order the sidebar's agents mod publishes.
const AGENT_STEPS = { j: "agent.next", n: "agent.next", k: "agent.prev", p: "agent.prev" };
// The sheets use the Keybinds panel's groups (help/main.js) and its action
// names. A row's keys pair with the " / " parts of its label. Keys show as
// typed, so case tells n from N. A key with a modifier
// (shift-tab) is a GPUI keystroke, shown by formatShortcut.
const CHEATSHEETS = {
  prefix: ["Prefix", [
    ["spaces", [
      [["N"], "space new"],
      [["w"], "space browse"],
      [["W"], "space rename"],
      [["D"], "space close"],
    ]],
    ["agents", [
      [["a"], "agent browse"],
    ]],
    ["tabs", [
      [["c"], "tab new"],
      [["n", "p"], "tab next / prev"],
      [["1–9"], "tab select 1–9"],
      [["T"], "tab rename"],
      [["X"], "tab close"],
    ]],
    ["panes", [
      [["s", "v"], "pane split down / right"],
      [["h", "j", "k", "l"], "pane go left / down / up / right"],
      [["Tab", "shift-tab"], "pane next / prev"],
      [["x"], "pane close"],
      [["z"], "pane zoom"],
      [["g"], "pane navigate"],
    ]],
    ["terminal", [
      [["["], "copy mode"],
    ]],
    ["window", [
      [["b"], "sidebar rail"],
      [[","], "app settings"],
      [["?"], "app help"],
    ]],
  ], "(waiting for a key)"],
  spaces: ["Space navigation", [
    ["spaces", [
      [["1–9"], "space select 1–9"],
      [["j", "k"], "space next / prev"],
      [["n", "p"], "space next / prev"],
      [["gg", "G"], "space first / last"],
      [["/"], "picker open"],
      [["Enter"], "confirm"],
    ]],
  ]],
  agents: ["Agent navigation", [
    ["agents", [
      [["1–9"], "agent select 1–9"],
      [["j", "k"], "agent next / prev"],
      [["n", "p"], "agent next / prev"],
      [["gg", "G"], "agent first / last"],
      [["/"], "picker open"],
      [["Enter"], "confirm"],
    ]],
  ]],
  navigate: ["Navigation mode", [
    ["spaces", [
      [["n", "p"], "space next / prev"],
    ]],
    ["panes", [
      [["h", "j", "k", "l"], "pane go left / down / up / right"],
      [["←", "↓", "↑", "→"], "pane go left / down / up / right"],
    ]],
  ]],
};

// Copied from the shipped help mod: a mod cannot import from another mod's folder.
function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// Copy mode's panel: Herdr's popup at the bottom center, above the status bar.
// Popups have no bottom anchor, so the point comes from the window's size.
// Popups do not size to content: 704 leaves the same margin after the hints as before COPY.
const COPY_PANEL = { width: 704, height: 48, bottom: 40 };

function copyModeOverlay(size) {
  const { width, height, bottom } = COPY_PANEL;
  const w = Math.min(width, size.width);
  return {
    mod: "copy-mode",
    kind: "popup",
    width: w,
    height,
    at: { x: Math.max(0, Math.round((size.width - w) / 2)), y: Math.max(0, size.height - height - bottom) },
  };
}

function openCopyMode() {
  // The global window is GPUI's; the herdr import named window is another thing.
  const size = globalThis.window?.viewport_size?.();
  if (!size) {
    return run("mod.open", { name: "copy-mode" });
  }
  return openOverlay(copyModeOverlay(size));
}

function keyLabel(key, mac) {
  return key.includes("-") ? formatShortcut(key, mac) : key;
}

function shortcutRow([keys, label], t, mac) {
  return h_flex()
    .h(32)
    .px(8)
    .rounded(7)
    .items_center()
    .child(div().w(190).text_color(t.accent).child(keys.map(key => keyLabel(key, mac)).join(" / ")))
    .child(div().text_color(t.foreground).child(label));
}

function adjacentSpace(list, key) {
  const index = list.findIndex(space => space.id === focused()?.space);
  return list[index + SPACE_STEPS[key]];
}

function findSidebar(node) {
  if (node?.id === "sidebar") {
    return node;
  }
  for (const child of node?.children ?? []) {
    const sidebar = findSidebar(child);
    if (sidebar) {
      return sidebar;
    }
  }
}

// Match the header button and share its saved width. Do not hide the sidebar.
function toggleSidebarRail() {
  const sidebar = findSidebar(layout());
  if (!sidebar) {
    return;
  }
  const width = sidebar.size?.px;
  const collapsed = (width ?? Infinity) < 160;
  if (!collapsed && width != null) {
    setShared("sidebar.width", width);
  }
  setShared("sidebar.collapsed", !collapsed);
  const platform = window()?.platform;
  let px = 44;
  if (collapsed) {
    px = shared("sidebar.width") ?? 268;
  } else if (platform === "macos") {
    px = 76;
  }
  run("layout.resize", { id: "sidebar", px });
}

function prefixAction(key) {
  if (/^[1-9]$/.test(key)) {
    return ["tab.select", { index: Number(key) }];
  }
  if (key === "tab" || key === "shift-tab") {
    const current = focused();
    if (!current) {
      return;
    }
    const inTab = panes().filter(p => p.tab === current.tab);
    const index = inTab.findIndex(p => p.pane === current.pane);
    if (index < 0 || inTab.length < 2) {
      return;
    }
    let step = 1;
    if (key === "shift-tab") {
      step = -1;
    }
    return ["pane.focus", { pane: inTab[(index + step + inTab.length) % inTab.length].pane }];
  }
  if (Object.hasOwn(ACTIONS, key)) {
    return ACTIONS[key];
  }
}

export default class Prefix extends View {
  init(_props, cx) {
    this.mode = "prefix";
    this.pendingG = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  spaceKey(key, overlay) {
    const doubleG = key === "g" && this.pendingG;
    this.pendingG = key === "g" && !doubleG;
    if (this.pendingG) {
      return;
    }
    if (key === "/") {
      closeOverlay(overlay);
      return run("mod.open", { name: "picker" });
    }
    const list = spaces();
    if (/^[1-9]$/.test(key)) {
      const space = list[Number(key) - 1];
      if (space) {
        closeOverlay(overlay);
        return run("space.select", { id: space.id });
      }
      return;
    }
    let space;
    if (doubleG) {
      space = list[0];
    } else if (key === "shift-g") {
      space = list[list.length - 1];
    } else if (Object.hasOwn(SPACE_STEPS, key)) {
      space = adjacentSpace(list, key);
    }
    if (space) {
      run("space.select", { id: space.id });
      this.handle.focus();
    }
  }

  agentKey(key, overlay) {
    const doubleG = key === "g" && this.pendingG;
    this.pendingG = key === "g" && !doubleG;
    if (this.pendingG) {
      return;
    }
    if (key === "/") {
      closeOverlay(overlay);
      return run("mod.open", { name: "picker" });
    }
    const count = agents().length;
    if (/^[1-9]$/.test(key)) {
      if (Number(key) <= count) {
        closeOverlay(overlay);
        return run("agent.select", { index: Number(key) });
      }
      return;
    }
    if (doubleG && count > 0) {
      run("agent.select", { index: 1 });
    } else if (key === "shift-g" && count > 0) {
      run("agent.select", { index: count });
    } else if (Object.hasOwn(AGENT_STEPS, key)) {
      run(AGENT_STEPS[key], {});
    } else {
      return;
    }
    this.handle.focus();
  }

  key(e, cx) {
    cx.stop_propagation();
    const key = e.keystroke;
    const overlay = props().overlay;
    if (e.key === "escape" || key === "ctrl-s") {
      return closeOverlay(overlay);
    }
    if (this.mode === "prefix" && Object.hasOwn(SUBMODES, key)) {
      this.mode = SUBMODES[key];
      cx.notify();
      return;
    }
    if (this.mode === "spaces" || this.mode === "agents") {
      if (key === "enter") {
        return closeOverlay(overlay);
      }
      if (key === "g" && e.is_held) {
        return;
      }
      if (this.mode === "agents") {
        return this.agentKey(key, overlay);
      }
      return this.spaceKey(key, overlay);
    }
    if (this.mode === "navigate") {
      if (key === "n" || key === "p") {
        const next = adjacentSpace(spaces(), key);
        if (next) {
          run("space.select", { id: next.id });
        }
      } else if (Object.hasOwn(DIRECTIONS, key)) {
        run("pane.go", { direction: DIRECTIONS[key] });
      }
      this.handle.focus();
      return;
    }
    const action = prefixAction(key);
    closeOverlay(overlay);
    if (key === "[" || key === "bracketleft") {
      return openCopyMode();
    }
    if (key === "b") {
      return toggleSidebarRail();
    }
    if (action) {
      run(...action);
    }
  }

  render() {
    const t = theme();
    const mac = window()?.platform === "macos";
    const [title, groups, hint] = CHEATSHEETS[this.mode];
    // The Keybinds panel's layout and sizes (help/main.js), without its filter:
    // every key here is a command.
    return v_flex()
      .id("prefix")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full()
      .min_h(0)
      .p(18)
      .gap(14)
      .bg(t.popover)
      .text_size(12)
      .child(
        h_flex()
          .h(22)
          .items_center()
          .justify_between()
          .child(h_flex().items_center().gap(6)
            .child(div().text_size(15).font_semibold().text_color(t.foreground).child(title))
            .when(hint, el => el.child(div().text_color(t.dim).child(hint))))
          .child(div().id("prefix-esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeOverlay(props().overlay)).child("Esc")),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .py(2)
          .gap(10)
          .children(
            groups.map(([name, rows]) =>
              v_flex()
                .gap(2)
                .child(div().text_size(11.5).font_medium().text_color(t.dim).child(name))
                .children(rows.map(row => shortcutRow(row, t, mac))),
            ),
          ),
      );
  }
}
