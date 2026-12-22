# agwidget

Small Mac-style widgets that live on the Windows desktop, just above the wallpaper. Built with Tauri (Rust + plain HTML/CSS/JS).

> Early work in progress. There is no installer yet. See [PLAN.md](PLAN.md) for what comes next.

## Widgets

| Widget | Shows | Needs |
|---|---|---|
| Claude | 5-hour and weekly plan usage | A local file, `~/.claude/usage-status.json`, which nothing in this repo creates yet |
| GitHub | Contribution graph, today, streak | Your username |
| GitLab | Contribution graph, today, streak | Address and username; a `read_user` token to count private projects |
| Clock | Analog clock | Nothing |
| Battery | Charge, charging state, time left | A PC with a battery |

- Widgets stay visible after Win+D and never cover your apps.
- Drag a widget to move it. Double-click it to open the related page or app.
- Left-click the tray icon for Settings: size, visibility, colors, theme, opacity, blur, corners and accounts.

## Privacy

Everything stays on your PC. The app only contacts GitHub and the GitLab server you enter. The GitLab token is stored in Windows Credential Manager and is sent only to that server. Settings are in `%APPDATA%\local.widgets.desktop`.

## Build

You need Windows 11, [Rust](https://rustup.rs) (MSVC), the Visual Studio C++ Build Tools and Node.js.

```powershell
npm install
powershell -ExecutionPolicy Bypass -File build.ps1
```

This builds `app\widgets.exe` and starts it. Add `-Clean` to delete the temporary build files (2–4 GB) afterwards. The first run turns on "Start with Windows"; you can turn it off in Settings.

## Layout of the code

| Path | What it does |
|---|---|
| `ui/app.js`, `ui/style.css` | The widgets |
| `ui/look.js` | Turns the saved appearance into CSS variables |
| `ui/settings.*` | The Settings window |
| `src-tauri/src/main.rs` | Windows, tray, saved state, data requests |
| `src-tauri/src/desktop.rs` | Windows API calls: pinning to the desktop, wallpaper, credentials, battery |

## License

agwidget is released under the [MIT License](LICENSE).
