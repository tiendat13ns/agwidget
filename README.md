# agwidget

Small Mac-style widgets that live on the Windows desktop, just above the wallpaper. Built with Tauri (Rust + plain HTML/CSS/JS).

> Early work in progress. There is no release to download yet, so build it yourself for now. See [PLAN.md](PLAN.md) for what comes next.

## First start

A welcome window shows every widget. Choose the ones you want, fill in what they need, and decide whether agwidget starts with Windows. Nothing appears on the desktop before you finish. Everything can be changed later in Settings, behind the agwidget icon next to the clock in the taskbar.

## Widgets

| Widget | Shows | Needs |
|---|---|---|
| Claude | 5-hour and weekly plan usage, as rings or bars | Claude Code 2.1.292 or later, in a terminal or an editor, and a plan with usage limits such as Pro or Max |
| Claude Code | Graph of the messages you send each day, today, streak | Claude Code on this PC |
| GitHub | Contribution graph, today, streak | Your username |
| GitLab | Contribution graph, today, streak | Address and username; a `read_user` token to count private projects |
| Clock | Analog clock | Nothing |
| Battery | Charge, charging state, time left | A PC with a battery |
| Photo | One photo, or the photos of a folder in turn | A photo or folder |
| Calendar | This month, with Vietnamese lunar dates if you like | Nothing |
| Countdown | Days until or since a date | A name and a date |
| Weather | Now and the next days | A city |

Add and remove widgets in Settings. Photo, Countdown and Weather can be added more than once. A hidden widget uses no memory.

- Widgets stay visible after Win+D and never cover your apps.
- Drag a widget to move it. It snaps to the screen edges and to other widgets; hold Alt to place it freely.
- Double-click a widget to open the related page or app.
- Right-click a widget to open its settings, refresh it, lock all positions or hide it.
- Set the width and height of each widget separately. The content rearranges to fit: a wider graph shows more weeks, a taller one has larger cells.
- Two materials: frosted glass, or liquid glass, which is clear, bends the wallpaper at its edge, and turns light or dark to keep the text readable.
- Settings also has colors, theme, opacity, blur, corners and accounts. Right-click a widget or left-click the tray icon to open it.

## Claude usage

Open the Claude widget in Settings and press **Connect**. This adds a small plugin, [claude-plugin](claude-plugin), to your Claude Code. Claude Code gives the plugin your 5-hour and weekly percentages, and the plugin saves them in `~/.claude/usage-status.json`, where the widget reads them. It reads no chats and no login, and uses no network. **Disconnect** removes the plugin and the file.

The numbers appear after your next message in a new Claude Code session, and change only while you use Claude Code on this PC.

The **Claude Code** widget needs no plugin. While it is on the desktop, the app goes through the session files in `~/.claude/projects` and counts the messages you sent. It keeps only a number and the half hour of each message, in `activity.json` next to its settings, so the graph outlives the sessions that Claude Code deletes after 30 days.

## Updates

A copy from the installer asks GitHub for a newer release when it starts and every six hours. If there is one, Settings and the menus show it; the app downloads and installs it only when you press **Update now**, after checking its SHA-256 against the one GitHub gives. A copy you built yourself does not update itself.

## Privacy

Everything stays on your PC. The app only contacts GitHub, for your contributions and for updates, the GitLab server you enter, and Open-Meteo for the weather widget. Open-Meteo receives the city you search for and the coordinates of the one you choose; the app never asks Windows for your location. The GitLab token is stored in Windows Credential Manager and is sent only to that server. Settings are in `%APPDATA%\io.github.tiendat13ns.agwidget`.

## Build

You need Windows 11, [Rust](https://rustup.rs) (MSVC), the Visual Studio C++ Build Tools and Node.js.

```powershell
npm install
powershell -ExecutionPolicy Bypass -File build.ps1
```

This builds `app\agwidget.exe` and starts it. Add `-Clean` to delete the temporary build files (2–4 GB) afterwards.

To make a release:

1. Set the version in `src-tauri/Cargo.toml`.
2. Run `build.ps1 -Installer`. It makes `app\agwidget_<version>_x64-setup.exe`.
3. Create a GitHub release with the tag `v<version>` and attach that file, keeping the end of its name (`-setup.exe`). The text of the release is what users see under **What's new**.

## Layout of the code

| Path | What it does |
|---|---|
| `ui/widgets.js`, `ui/card.css` | Loads the data and draws each widget at any size; shared with the Settings preview |
| `ui/app.js`, `ui/style.css` | The desktop window around a widget: glass background, mouse, timers |
| `ui/glass.js` | Liquid glass: bends the wallpaper copy and picks the tint |
| `ui/lunar.js` | Vietnamese lunar calendar |
| `ui/look.js` | Turns the saved appearance into CSS variables |
| `ui/settings.*` | The Settings window |
| `ui/welcome.*` | The welcome window of the first start |
| `ui/setup.js` | Examples, account status and city search, shared by both windows |
| `src-tauri/src/main.rs` | Windows, tray, saved state, data requests |
| `src-tauri/src/claude.rs`, `claude-plugin/` | Connects to Claude Code, and the plugin that hands over the plan usage |
| `src-tauri/src/activity.rs` | Counts the messages in Claude Code's session files |
| `src-tauri/src/old_name.rs` | Moves the settings of a copy from before the app was called agwidget |
| `src-tauri/src/update.rs` | Finds, checks and installs new versions |
| `src-tauri/src/layout.rs` | Snapping, finding a free spot, and moving neighbors when a widget is resized; pure and unit-tested |
| `src-tauri/src/desktop.rs` | Windows API calls: pinning to the desktop, wallpaper, credentials, battery |

## Credits

Weather data by [Open-Meteo](https://open-meteo.com) (CC BY 4.0, free for non-commercial use). The lunar calendar follows Ho Ngoc Duc's algorithm.

## License

agwidget is released under the [MIT License](LICENSE).
