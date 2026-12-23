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
| Medium | Uninstalling does not take the Claude Code plugin out of Claude Code |

---

## Phase 1: sizing, Settings, desktop behavior (done)

### 1.1 Separate width and height

Each widget gets a **Width** and a **Height** slider. Content rearranges to fit; it is never stretched.

| Widget | Default | Width | Height | How content adapts |
|---|---|---|---|---|
| Claude | 340 × 176 | 160–520 | 110–360 (rings: from 150) | Rings: side by side or stacked, text under or beside them, whichever makes the rings largest. Bars: two full-width bars |
| GitHub, GitLab | 340 × 176 | 200–900 | 130–320 | Taller: larger cells. Wider: more weeks, up to a full year (53) |
| Clock | 162 × 162 | 120–400 | 120–400 | The face stays round and centered |
| Battery | 162 × 162 | 130–400 | 120–400 | The ring stays round; wide: text moves beside it |

The ranges are starting points, to be adjusted in the browser preview.

Work:
- [x] `state.json`: replace `sizes: {label: scale}` with `sizes: {label: [width, height]}`. Convert old values on load, so existing layouts are kept.
- [x] `main.rs`: replace the scale logic in `set_size` and `resize` with width and height. Keep the current rules: keep the top edge and the nearest side, move neighbors along, and compute from the positions at the start of the drag.
- [x] `widgets.js`: compute the layouts above from the widget size, with cell size from height and number of weeks from width. Redraw on resize. Settings uses the same code for its preview.
- [x] Stop using webview zoom. Text size follows the widget size within fixed limits (at least 11 px).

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

- [x] Left: widget list with switches, then **Style** (theme, background, opacity, blur, corners, palettes) and **General** (start with Windows, lock, reset layout, version).
- [x] The preview draws the selected widget with the real widget code, not a separate mock-up.
- [x] Account fields appear only in the widgets that need them, with a clear status: connected, wrong token, or offline.
- [x] Changes apply at once. Only the token has a Save button, because it is checked first.
- [x] Everything works from the keyboard; no page scrolls at the default window size.

### 1.3 On the desktop

- [x] Right-click menu on every widget: Settings (opens at that widget), Refresh, Lock position, Hide.
- [x] Snap while dragging: to screen edges (16 px margin) and to the edges of other widgets, within 10 px. Hold Alt to turn it off.
- [x] Lock: locked widgets cannot be dragged. One setting for all widgets.
- [x] Short hint the first time a widget is hovered: "Drag to move, right-click for options".

Done when: a new user can find Settings, move, resize and hide a widget without help.

---

## Phase 1.5: more widgets (done)

Order: foundation, then Photo and Countdown, then Calendar, then Weather. The rest of phase 2 follows, so the welcome window can offer all of them.

### Foundation
- [x] The user has a list of widgets, with **Add widget** and **Remove** in Settings. Photo, Countdown and Weather can be added more than once (`photo-1`, `photo-2`).
- [x] A hidden widget has no window and uses no memory (moved here from phase 2).
- [x] A new widget goes to the first free spot, from the top-right corner down.
- [x] Options of one widget (photo path, date, city) are saved per widget in `state.json`.

### Widgets

| Widget | Default | Shows | Options |
|---|---|---|---|
| Photo | 340 × 226 | One image, or the images of a folder in turn; always fills the widget | File or folder, how often to change |
| Countdown | 162 × 162 | Days until or since a date | Name, date, repeat every year |
| Calendar | 340 × 264 | The current month, today marked | Vietnamese lunar dates, first day of the week |
| Weather | 340 × 176 | Now and the next days | City, °C or °F |

- [x] Photo keeps only a reduced copy in memory.
- [x] Lunar dates are computed on the PC (UTC+7) and checked against known dates.
- [x] Weather uses Open-Meteo: no account and no key. The city is typed by the user; the app never asks for the location. Credit in Settings and README.

Later, if wanted: now playing, tasks from agnote, CPU and memory. Not planned: news, stocks.

---

## Phase 2: ready for other people

### 2.1 First run
- [x] Welcome window: choose widgets, then enter only the accounts those widgets need.
- [x] Ask about "Start with Windows" instead of turning it on.
- [x] Nothing appears on the desktop until the user has chosen. Closing the window early is fine: it comes back the next time.

### 2.2 Memory
- Hidden widgets without a window: moved to phase 1.5.
- [x] Target: three widgets in 130 MB or less, measured as private working set. Six widgets now take 120 MB once settled, and 160 MB right after the start (before: 283 MB).
- [x] All pages share one process (`--process-per-site`), and nothing is drawn by the graphics card (`--disable-gpu`). Settings stays above 120 frames per second on the development PC.
- [x] A widget keeps the pixels of its wallpaper copy only while it moves.
- [ ] Check on a slow PC that Settings is still smooth without the graphics card.

### 2.3 Claude usage on any PC
Rules: no scraping and no reading of login tokens.
- [x] Official source: Claude Code hands plan limits to plugins with a hooks module ("mods"). They also run in the VS Code extension and the desktop app; the documentation of the status line, which has the same numbers, does not mention either.
- [x] Connect and Disconnect buttons in Settings. They use Claude Code's own `claude plugin` commands and never edit its settings directly.
- [x] Claude Code widget: messages per day, like the graph in `/stats`. Reads session files only while the widget is on the desktop, and keeps times, never text. The format of these files is not documented, so check it when Claude Code changes.
- [ ] Try it on a second PC with a real account, from Connect to the first numbers.
- [ ] Find the Claude Code inside the Claude desktop app, for people who have only that.

### 2.4 Reliability
- [x] Pages are loaded again if their shared process crashes, and the app starts again if WebView2 itself crashes, the app freezes, or Explorer replaces the desktop. Tested by killing or freezing each part, in a throwaway profile.
- [x] A widget on a missing monitor is shown on the main one, and goes back when its monitor returns. Only a drag by the user changes the remembered place.
- [x] Clear messages for offline, expired token, and unknown username. Offline widgets try again every minute, and at once when the network is back.
- [ ] Try by hand: a real Explorer restart, sleep and wake, a second monitor, and a different display scaling per monitor.

---

## Phase 3: release

- [ ] Before the first release, because the installer and the updates depend on it: rename the app from `widgets` to `agwidget`, including the exe, tray, data folder, autostart entry and stored token. Move existing data over, and install the Claude Code plugin again, because it loads from the data folder.
- [x] Choose a license (MIT).
- [x] NSIS installer (`build.ps1 -Installer`) that also installs WebView2 when it is missing.
- [x] Update notice that the user clicks to install, as in agnote. It reads the latest GitHub release, so it does nothing before the first one.
- [ ] Take the Claude Code plugin out when the app is uninstalled.
- [ ] Vietnamese and English interface.
- [ ] Screenshots in the README, then the first GitHub Release.

An unsigned installer triggers a Windows SmartScreen warning. Explain it in the README, or buy a certificate later.

---

## Working rules

- **Protect the desktop.** Widgets belong to Explorer's desktop window, so a frozen app freezes the desktop. Never block the main thread and never take the same lock twice in one statement. Keep `restart_if_frozen`. Tests must stop the app if the desktop stops answering.
- **Glass.** In Settings only the sidebar and the controls are glass; content stays solid. Liquid glass must keep main text at 4.5:1 or better on any wallpaper. Small secondary text reaches 3.9:1 on the worst one (half black, half white); raise it to 4.5:1.
- **Motion.** Springs without overshoot (`--spring` in `card.css`). Things leave the way they came, answer on the press, and can be interrupted. Follow the Windows settings for reduced motion, reduced transparency and contrast.
- **Preview first.** Check UI changes in a browser with a stubbed `__TAURI__`, then build once.
- **Build lightly.** Use `build.ps1` (half the cores, low priority), and `-Clean` when finished.
- **Keep user data safe.** Back up `state.json` and `look.json` before tests that change them.

## Not planned for now

macOS and Linux versions, plug-ins.
