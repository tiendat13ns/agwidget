# Plan

Goal: turn a personal tool into something other people can install and enjoy without instructions.

## What users need

1. **Read it at a glance.** The main number is large and readable from a distance.
2. **Only what they use.** Many people have no GitLab or Claude account.
3. **Works right away.** No files to edit, no manual to read.
4. **Fits their desktop.** Own width, height, position and colors for each widget.
5. **Stays out of the way.** Light, never freezes, never covers a window.

## Known problems

| Severity | Problem |
|---|---|
| High | The Claude widget needs `usage-status.json`, which only a private add-on writes today |
| High | First run shows all five widgets, including empty ones without an account |
| High | Settings is hard to find: Windows 11 often hides the tray icon, and right-clicking a widget does nothing |
| Medium | Size only scales the whole widget; width and height cannot be set separately |
| Medium | Dragging does not align widgets, and it is easy to move one by accident |
| Medium | Size and color of one widget are on different pages |
| Medium | Hidden widgets still use memory (about 15 MB each) |
| Low | "Start with Windows" is turned on without asking |
| Low | The Appearance page needs a little scrolling |

---

## Phase 1: sizing, Settings, desktop behavior

### 1.1 Separate width and height

Each widget gets a **Width** and a **Height** slider. Content rearranges to fit; it is never stretched.

| Widget | Default | Width | Height | How content adapts |
|---|---|---|---|---|
| Claude | 340 × 176 | 160–520 | 150–360 | Wide: rings side by side. Narrow and tall: rings stacked. Rings grow with the free space |
| GitHub, GitLab | 340 × 176 | 200–900 | 130–320 | Taller: larger cells. Wider: more weeks, up to a full year (53) |
| Clock | 162 × 162 | 120–400 | 120–400 | The face stays round and centered |
| Battery | 162 × 162 | 130–400 | 120–400 | The ring stays round; wide: text moves beside it |

The ranges are starting points, to be adjusted in the browser preview.

Work:
- [ ] `state.json`: replace `sizes: {label: scale}` with `sizes: {label: [width, height]}`. Convert old values on load, so existing layouts are kept.
- [ ] `main.rs`: replace the scale logic in `set_size` and `resize` with width and height. Keep the current rules: keep the top edge and the nearest side, move neighbors along, and compute from the positions at the start of the drag.
- [ ] `style.css`: container queries for the layouts above. Remove the fixed 12 px cells.
- [ ] `app.js`: compute cell size from height and number of weeks from width; redraw on resize.
- [ ] Stop using webview zoom. Text size follows the widget size within fixed limits (at least 11 px).

Done when: no text is cut off at any allowed size, and moving a slider away and back restores the exact layout.

### 1.2 New Settings window

One place per widget, instead of one page per kind of option.

```
+----------------+--------------------------------------+
| Widgets        |  [ live preview of this widget ]     |
|  Claude    on  |                                      |
|  GitHub    on  |  Show on desktop               (on)  |
|  GitLab    off |  Width      ----o-------      340    |
|  Clock     off |  Height     --o---------      176    |
|  Battery   off |  Color      o o o o o  custom        |
|                |  Account    [ username ]             |
| Style          |                                      |
| General        |  Reset this widget                   |
+----------------+--------------------------------------+
```

- [ ] Left: widget list with switches, then **Style** (theme, background, opacity, blur, corners, palettes) and **General** (start with Windows, lock, reset layout, version).
- [ ] The preview draws the selected widget with the real widget code, not a separate mock-up.
- [ ] Account fields appear only in the widgets that need them, with a clear status: connected, wrong token, or offline.
- [ ] Changes apply at once. Only the token has a Save button, because it is checked first.
- [ ] Everything works from the keyboard; no page scrolls at the default window size.

### 1.3 On the desktop

- [ ] Right-click menu on every widget: Settings (opens at that widget), Refresh, Lock position, Hide.
- [ ] Snap while dragging: to screen edges (16 px margin) and to the edges of other widgets, within 10 px. Hold Alt to turn it off.
- [ ] Lock: locked widgets cannot be dragged. One setting for all widgets.
- [ ] Short hint the first time a widget is hovered: "Drag to move, right-click for options".

Done when: a new user can find Settings, move, resize and hide a widget without help.

---

## Phase 2: ready for other people

### 2.1 First run
- [ ] Welcome window: choose widgets, then enter only the accounts those widgets need.
- [ ] Ask about "Start with Windows" instead of turning it on.
- [ ] Nothing appears on the desktop until the user has chosen.

### 2.2 Memory
- [ ] Do not create a window for a hidden widget; create it when it is shown.
- [ ] Target: three widgets in 130 MB or less, measured as private working set.

### 2.3 Claude usage on any PC
Open question, needs research before any promise. Rules: no scraping and no reading of login tokens.
- [ ] Check whether Claude Code offers an official local source for plan usage, such as status line data.
- [ ] If yes: add a setup button that explains what it changes and can undo it.
- [ ] If no: hide the Claude widget when the file is missing.

### 2.4 Reliability
- [ ] Test Explorer restart, sleep and wake, plugging in and removing a monitor, and different display scaling per monitor.
- [ ] Clear messages for offline, expired token, and unknown username.

---

## Phase 3: release

- [ ] Rename the app from `widgets` to `agwidget`, including the exe, tray, data folder, autostart entry and stored token. Move existing data over.
- [x] Choose a license (MIT).
- [ ] NSIS installer that also installs WebView2 when it is missing.
- [ ] Update notice that the user clicks to install, as in agnote.
- [ ] Vietnamese and English interface.
- [ ] Screenshots in the README, then the first GitHub Release.

An unsigned installer triggers a Windows SmartScreen warning. Explain it in the README, or buy a certificate later.

---

## Working rules

- **Protect the desktop.** Widgets belong to Explorer's desktop window, so a frozen app freezes the desktop. Never block the main thread and never take the same lock twice in one statement. Keep `exit_if_frozen`. Tests must stop the app if the desktop stops answering.
- **Preview first.** Check UI changes in a browser with a stubbed `__TAURI__`, then build once.
- **Build lightly.** Use `build.ps1` (half the cores, low priority), and `-Clean` when finished.
- **Keep user data safe.** Back up `state.json` and `look.json` before tests that change them.

## Not planned for now

Calendar, weather, system monitor, macOS and Linux versions, plug-ins.
