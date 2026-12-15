---
paths:
  - "herdr-app/**"
---

# herdr-app

herdr-app (`cask "herdr-app"`) is the Herdr desktop app. The herdr TUI is a
separate package (`herdr/`). The Herdr team's guide ships in the app's home as
`~/.config/herdr-app/AGENTS.md`. Read it before you change a layout, mod or
key.

## What the package tracks

Only files the person owns:

- `keymaps/{macos,linux}/`: native Herdr App v0.1.16 shortcuts plus the
  shared `ctrl-s` opener and the global `ctrl-h/j/k/l` vim-nav bindings. Herdr reads one `keys.json`
  and does not merge custom files with its defaults. When upgrading, compare
  each map with the new platform defaults before adding changed bindings.
- `mods/vim-nav-{left,down,up,right}/`: vim-aware `ctrl-h/j/k/l` (a port
  of the `vim-herdr-navigation` plugin). Each key runs
  `mod.open:vim-nav-<direction>`. The mod opens as an invisible 1x1 popup,
  sends the chord to a foreground Vim or runs `pane.go`, and closes itself.
  It sends the chord with `terminal.send_key`. Do not use `hc keys`: it
  waits for ~3 s of quiet, so a chord typed just after other keys arrives late.
  The four files are the same apart from the `DIRECTION` line, and a test
  checks this. `mod.open` takes no props, and Herdr refuses an import from
  another mod's folder. The Neovim side is
  `nvim/.config/nvim/lua/herdr_navigation.lua`, which calls
  `herdr-app do pane.go` when `HC_TERMINAL_ID` is set.
- `mods/prefix/`: shared TUI-style shortcuts. `Shift+n` creates a space,
  `c` creates a tab, `s` and `v` split panes, and `,` opens settings.
  `w` opens space navigation: `1`–`9` jump by position and close the overlay.
  `j` or `n` selects the next space. `k` or `p` selects the previous space.
  `gg`/`G` switch to the first/last space. `Enter` confirms the current space
  and closes the overlay. `Esc` also closes the overlay.
  `/` opens the original picker.
  `a` opens agent navigation with the same keys. It uses `agent.select`,
  `agent.next` and `agent.prev`, so it follows the order that the sidebar's
  `agents` mod publishes with `setAgentOrder` (pins first, then its sort).
  A mod cannot read that order, so `j`/`k` follow Herdr's steps and can
  wrap at the ends. `G` selects index `agents().length`.
  `[` opens copy mode (see `mods/copy-mode/`).
  `b` collapses or expands the sidebar. The native direct shortcuts
  (`Cmd+B` on macOS and `Ctrl+Shift+B` on Linux) still hide or show it.
  The sheet copies the shipped Keybinds panel (`mods/help/`): its groups,
  sizes, colours and action-name labels. Keys show as typed, so case tells
  `n` from `N`. Only `Shift+Tab` uses a glyph, from the panel's
  `formatShortcut` (`⇧Tab`). It has no filter input, because every key
  is a command.
- `mods/copy-mode/`: a vi-style copy mode for the focused terminal. The
  prefix opens it with `[`. It moves Herdr's text selection: a one-cell
  selection is the cursor. `h/j/k/l`, `0`/`^`/`$` and `gg`/`G` move it.
  `$` goes to the last non-blank cell of the line and follows Herdr's
  wraps. On a line with no text it goes to column 0.
  `w`/`b`/`e` move by words, `W`/`B`/`E` by blank-separated WORDs (as in
  tmux), and `{`/`}` by paragraphs.
  `Ctrl+u`/`Ctrl+d` move it and the view half a page, and `Ctrl+b`/`Ctrl+f`
  a full page. A count repeats a motion (`5k`). `/` and `?` search forward
  and backward (upper case in the query matches case), and `n`/`N` repeat.
  In move state a search selects the whole match, like tmux's
  `copy-mode-current-match-style`, and keeps the cursor on its first cell.
  Herdr has one selection, so other matches get no highlight. In a
  selection, a search moves only the end, as in tmux.
  While the search field is open, the key handler stops only `Esc` and
  `Enter`: GPUI does not type a stopped key into the field.
  `v` or `space` starts a selection and `V` a line selection. `y` or
  `Enter` copies and closes. In move state they copy the cursor line. `q`,
  `Esc` or `Ctrl+c` close without copying. In a selection, as in the TUI,
  `Esc` clears it. The panel keeps the same hints in a selection: Herdr
  cannot resize an open popup, so the panel does not grow for the TUI's
  `selecting`, `esc clear` and `q exit`. Closing returns a scrolled view
  to the bottom.
  In move state the mod selects the target cell directly, from the size in
  `terminals()` and `panes()[].scroll`, and scrolls the view itself:
  `terminal.select` does not scroll and fails outside the history. A wider
  `adjust_selection` step would flash a line or a page. `focused().selection`
  shows a command's result a frame late, so the mod waits before it reads it.
  Herdr has no word motions and `terminal.search` only opens the find bar, so
  word, paragraph, `$` and search motions read Herdr's own rows with
  `terminalRows()`, 128 rows at a time, only the blocks a motion reaches.
  Its rows use the selection's row numbers and keep Herdr's wraps. Do not
  use `hc read`: it gives logical lines, and wrapping them again moves rows
  away from the cursor row. In a selection, these motions send one
  `terminal.select {at: anchor, to, mode}`. `adjust_selection` steps
  (`line_start`, then `right` per column) can end one cell off the target.
  Its panel shows the herdr TUI hints in a popover with keycaps and the
  UI font. Its `COPY` title uses the prefix title size (15, semibold). The prefix opens it at the bottom center:
  popups have no bottom anchor, so it reads the window size from GPUI's
  global `window.viewport_size()` (the `herdr` import named `window` is
  another function) and gives `openOverlay` that point. The popup grows to
  the panel's content height. `mod.json` (top, for a plain `mod.open`) is
  the fallback.
  After you add a mod folder, run `bash herdr-app/install.sh` again
  (`--no-folding` links files, not folders).

Herdr writes everything else (`settings.json`, `shared.json`, `view.json`,
`layouts/.state/`, `icons/`, `frame/`) and the shipped layouts and mods.
Keep those out of the package.

## Keys that reach a mod

A `<mod>.<command>` key reaches only a mod that the shown layout holds,
and Herdr owns the shipped layouts. A `mod.open:<name>` key works in any
layout, so the package binds its keys that way. A layout clone gets no
updates from the shipped layout it copies.

A mod that `mod.open` runs must return at once when `checking()` is true.
`herdr-app check` runs `init()` for real, and `props()` is null then.

## Install with Stow

From the main checkout, use the wrapper to select the platform keymap and
check both packages for conflicts before linking either one:

```sh
bash herdr-app/install.sh --dry-run
bash herdr-app/install.sh
```

Alternatively, use plain Stow. Select `macos` or `linux` explicitly and use
`-n` on both commands first to check for conflicts:

```sh
stow --no-folding -t ~ herdr-app
stow --no-folding -d herdr-app/keymaps -t ~ macos
```

To remove both sets of links, use `bash herdr-app/install.sh --delete`.
Neither method installs a second copy of the app or changes device settings.

Without `--no-folding`, Stow links whole folders (`layouts/`, `mods/<name>/`)
when they do not exist yet. Herdr then writes `main.json`, `.state/` and mod
type files into the repo. Stow and Git ignore the generated mod type files.

Herdr loads mods through symlinks. A mod edit through a Stow link may not
hot-reload: restart the app if the change does not show. Run
`herdr-app check herdr-app/.config/herdr-app/mods/<name>/` after each mod
edit.

## Omarchy upgrades

Omarchy migrations run `omarchy-refresh-herdr-app`. It replaces a regular
`~/.config/herdr-app/keys.json` with Omarchy's default keymap and saves the
old file as `keys.json.bak.<time>`. The default has no `ctrl-s` prefix and
no vim-nav keys. The script keeps a symlinked `keys.json`, so `keys.json`
must stay the Stow link. `tests/stow/run.sh` checks this when the script is
installed.

If an upgrade replaced it, quit Herdr App, move `keys.json` aside and run
`bash herdr-app/install.sh` again from the main checkout. A running Herdr App
writes a new default `keys.json` at once when the file is missing, and Stow
then reports a conflict.

## Per-device setup

1. On macOS, install with `brew bundle --file=Brewfile` or keep your existing
   Herdr App installation. On Linux, use the
   [official download](https://herdr.dev/download/).
2. Quit Herdr App and preview the Stow links. Back up and move only the
   conflicting files reported in the preview, usually `keys.json`.
   If you already stowed the old keymap, its `keys.json` link can be dangling
   after this update. Move that link aside and rerun the preview. Leave the
   other Stow links in place.
3. Install from the main checkout and open the app.
4. If the device used the old `vim-nav` layout, run
   `herdr-app do layout.switch --name main`. Then remove the dangling
   `layouts/vim-nav.json` and `mods/vim-nav/` links under
   `~/.config/herdr-app`.
