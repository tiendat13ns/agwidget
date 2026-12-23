<div align="center">

<img src="src-tauri/icons/icon.png" alt="agwidget icon" width="128">

# agwidget

**Mac-style widgets for your Windows desktop.**<br>
Claude usage, GitHub and GitLab activity, calendar, weather, photos and more, just above the wallpaper.

[![Version](https://img.shields.io/github/v/release/tiendat13ns/agwidget?label=version&color=5101c1)](https://github.com/tiendat13ns/agwidget/releases/latest) [![Downloads](https://img.shields.io/github/downloads/tiendat13ns/agwidget/total?label=downloads&color=9b1fec)](https://github.com/tiendat13ns/agwidget/releases) ![Windows 11 x64](https://img.shields.io/badge/Windows%2011-x64-737373) ![Tauri](https://img.shields.io/badge/Tauri-2-737373?logo=tauri&logoColor=white)

[**Download**](https://github.com/tiendat13ns/agwidget/releases/latest) · [Features](#features) · [What's new](https://github.com/tiendat13ns/agwidget/releases) · [Privacy](#privacy) · [For developers](#for-developers)

<img src="docs/desktop.png" alt="Ten widgets of liquid glass on a purple wallpaper: Claude, Claude Code, weather, GitHub, GitLab, clock, calendar, photo, battery and countdown" width="880">

</div>

## Features

### Ten widgets

| Widget | Shows | Needs |
|---|---|---|
| **Claude** | 5-hour and weekly plan usage, as rings or bars | Claude Code 2.1.292 or later, in a terminal or an editor, and a plan with usage limits such as Pro or Max |
| **Claude Code** | Graph of the messages you send each day, today, streak | Claude Code on this PC |
| **GitHub** | Contribution graph, today, streak | Your username |
| **GitLab** | Contribution graph, today, streak | Address and username; a `read_user` token to count private projects |
| **Clock** | Analog clock | Nothing |
| **Battery** | Charge, charging state, time left | A PC with a battery |
| **Photo** | One photo, or the photos of a folder in turn | A photo or folder |
| **Calendar** | This month, with optional **Vietnamese lunar dates** | Nothing |
| **Countdown** | Days until or since a date | A name and a date |
| **Weather** | Now and the next days | A city |

Photo, Countdown and Weather can be added more than once.

### Any size, any color

Set the width and height of each widget separately, and its content rearranges to fit: a wider graph shows more weeks, a taller one has larger cells. Give every widget its own color, or pick a palette for all of them.

<img src="docs/sizes.png" alt="The same widgets in other sizes, colors and themes" width="880">

### Liquid glass

Choose between frosted glass and liquid glass, which is clear, bends the wallpaper at its edge, and turns light or dark to keep the text readable. Opacity, blur and corners are yours to change, with a live preview.

<img src="docs/settings.png" alt="Settings with a live preview of the GitHub widget, its size, color and account" width="640">

### Ready in a minute

The first start shows every widget. Choose the ones you want and fill in only what they need. Nothing appears on the desktop before you finish.

<img src="docs/welcome.png" alt="The welcome window, with four widgets chosen" width="720">

### And more

- Stays visible after <kbd>Win</kbd>+<kbd>D</kbd>, and never covers your apps.
- Snaps to the screen edges and to other widgets while you drag. Hold <kbd>Alt</kbd> to place a widget freely, or lock them all.
- Double-click a widget to open its page or app. Right-click it for its options.
- Light on memory: about 120 MB for six widgets. A hidden widget uses none.
- Tells you when a new version is out, and updates only when you click.

## Install

1. Download `agwidget_<version>_x64-setup.exe` from the [latest release](https://github.com/tiendat13ns/agwidget/releases/latest).
2. Open the file and follow the steps. It needs no administrator rights.

Settings are behind the agwidget icon next to the clock in the taskbar.

> [!NOTE]
> The installer is not code-signed yet, so Windows SmartScreen may show a warning. Click **More info → Run anyway** to continue.

**To uninstall,** use Windows Settings → Apps. If you connected the Claude widget, press **Disconnect** in its settings first, so that the plugin leaves Claude Code too.

## Claude usage

Open the Claude widget in Settings and press **Connect**. This adds a small plugin, [claude-plugin](claude-plugin), to your Claude Code. The numbers appear after your next message in a new Claude Code session, and change only while you use Claude Code on this PC.

The **Claude Code** widget needs no plugin.

<details>
<summary><b>What these widgets read</b></summary>

- **Claude:** Claude Code gives the plugin your 5-hour and weekly percentages, and the plugin saves them in `~/.claude/usage-status.json`, where the widget reads them. It reads no chats and no login, and uses no network. **Disconnect** removes the plugin and the file.
- **Claude Code:** while the widget is on the desktop, the app goes through the session files in `~/.claude/projects` and counts the messages you sent. It keeps only a number and the half hour of each message, in `activity.json` next to its settings, so the graph outlives the sessions that Claude Code deletes after 30 days.

</details>

## Privacy

Everything stays on your PC: no account, no tracking. The app only contacts:

- **GitHub**, for your contributions and to look for new versions;
- **the GitLab server you enter**. The token is stored in Windows Credential Manager and is sent only to that server;
- **Open-Meteo**, for the weather widget. It receives the city you search for and the coordinates of the one you choose. The app never asks Windows for your location.

Settings are in `%APPDATA%\io.github.tiendat13ns.agwidget`, and stay there when you update or reinstall.

## For developers

agwidget is built with Tauri: Rust, and plain HTML, CSS and JavaScript with no UI framework. You need Windows 11, [Rust](https://rustup.rs) (MSVC), the Visual Studio C++ Build Tools, [Node.js](https://nodejs.org) and Git.

```powershell
git clone https://github.com/tiendat13ns/agwidget.git
cd agwidget
npm install
powershell -ExecutionPolicy Bypass -File build.ps1
```

| Command | What it does |
|---|---|
| `build.ps1` | Build `app\agwidget.exe` and start it |
| `build.ps1 -Clean` | The same, then delete the temporary build files (2–4 GB) |
| `build.ps1 -Installer` | Build the installer into `app\` |

A copy you built yourself uses the same settings as the installed app, but does not update itself. What comes next is in [PLAN.md](PLAN.md).

<details>
<summary><b>Source layout</b></summary>

| Path | Role |
|---|---|
| `ui/widgets.js`, `ui/card.css` | Load the data and draw each widget at any size; shared with the Settings preview |
| `ui/app.js`, `ui/style.css` | The desktop window around a widget: glass background, mouse, timers |
| `ui/glass.js` | Liquid glass: bends the wallpaper copy and picks the tint |
| `ui/lunar.js` | Vietnamese lunar calendar |
| `ui/look.js` | Turns the saved appearance into CSS variables |
| `ui/settings.*`, `ui/welcome.*` | The Settings window, and the welcome window of the first start |
| `ui/setup.js` | Examples, account status and city search, shared by both windows |
| `src-tauri/src/main.rs` | Windows, tray, saved state, data requests |
| `src-tauri/src/claude.rs`, `claude-plugin/` | Connects to Claude Code, and the plugin that hands over the plan usage |
| `src-tauri/src/activity.rs` | Counts the messages in Claude Code's session files |
| `src-tauri/src/update.rs` | Finds, checks and installs new versions |
| `src-tauri/src/layout.rs` | Snapping, finding a free spot, and moving neighbors when a widget is resized; pure and unit-tested |
| `src-tauri/src/desktop.rs` | Windows API calls: pinning to the desktop, wallpaper, credentials, battery |
| `src-tauri/src/old_name.rs` | Moves the settings of a copy from before the app was called agwidget |

</details>

<details>
<summary><b>Release a new version</b></summary>

1. Set `version` in `src-tauri/Cargo.toml`.
2. Run `build.ps1 -Installer`.
3. Create a release tagged `v<version>` and attach `app\agwidget_<version>_x64-setup.exe`, keeping the end of its name. The text of the release is what users see under **What's new**.

Installed apps look for a new release when they start and every six hours, and show it in Settings and the menus. They download it only after a click on **Update now**, and check its SHA-256 against the one GitHub gives.

</details>

## License

agwidget is released under the [MIT License](LICENSE).

Weather data by [Open-Meteo](https://open-meteo.com) (CC BY 4.0, free for non-commercial use). The lunar calendar in `ui/lunar.js` follows the algorithm by **Hồ Ngọc Đức**.
