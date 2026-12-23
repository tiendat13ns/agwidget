#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;
mod layout;

use layout::Rect;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

/// Sizes are logical pixels: the default, and the range of the sliders in Settings
#[derive(Serialize)]
struct Kind {
    label: &'static str,
    title: &'static str,
    size: (u32, u32),
    width: (u32, u32),
    height: (u32, u32),
}

const WIDGETS: [Kind; 5] = [
    Kind { label: "claude", title: "Claude", size: (340, 176), width: (160, 520), height: (110, 360) },
    Kind { label: "github", title: "GitHub", size: (340, 176), width: (200, 900), height: (130, 320) },
    Kind { label: "gitlab", title: "GitLab", size: (340, 176), width: (200, 900), height: (130, 320) },
    Kind { label: "clock", title: "Clock", size: (162, 162), width: (120, 400), height: (120, 400) },
    Kind { label: "battery", title: "Battery", size: (162, 162), width: (130, 400), height: (120, 400) },
];

fn kind(label: &str) -> Option<&'static Kind> {
    WIDGETS.iter().find(|k| k.label == label)
}

/// Default layout, top to bottom. Two small widgets are as wide as one large one.
const ROWS: [&[&str]; 4] = [&["claude"], &["github"], &["gitlab"], &["clock", "battery"]];
const GAP: f64 = 16.0;

/// Accounts, edited in the Settings window: %APPDATA%\local.widgets.desktop\config.json
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Config {
    github_user: String,
    gitlab_url: String,
    gitlab_user: String,
}

/// How widgets look, edited in the Settings window (look.json) and applied by ui/look.js
#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Look {
    theme: String,
    tint: String,
    opacity: u8,
    blur: u8,
    radius: u8,
    colors: BTreeMap<String, String>,
    /// "rings" or "bars"
    claude_style: String,
}

impl Default for Look {
    fn default() -> Self {
        Self {
            theme: "auto".into(),
            tint: String::new(),
            opacity: 68,
            blur: 18,
            radius: 22,
            colors: BTreeMap::new(),
            claude_style: "rings".into(),
        }
    }
}

impl Look {
    fn load(app: &AppHandle) -> Self {
        read_json::<Self>(dir(app).join("look.json")).checked()
    }

    /// Bring out-of-range values (say, from a hand-edited file) back to something usable
    fn checked(mut self) -> Self {
        let hex = |s: &str| s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit());
        if !["auto", "light", "dark"].contains(&self.theme.as_str()) {
            self.theme = "auto".into();
        }
        if self.claude_style != "bars" {
            self.claude_style = "rings".into();
        }
        if !hex(&self.tint) {
            self.tint.clear();
        }
        self.opacity = self.opacity.min(100);
        self.blur = self.blur.min(40);
        self.radius = self.radius.min(40);
        self.colors.retain(|k, v| kind(k).is_some() && hex(v));
        self
    }
}

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(untagged)]
enum Size {
    Pixels(u32, u32),
    /// Before 0.2, one factor for both sides
    Scale(f64),
}

/// Written by the app: positions, sizes and hidden widgets
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    pos: HashMap<String, (i32, i32)>,
    sizes: HashMap<String, Size>,
    hidden: Vec<String>,
    locked: bool,
    autostart_asked: bool,
}

struct SavedState(Mutex<Saved>);

impl SavedState {
    /// Read something under the lock. Keep `f` small and never call back into this type from it (deadlock).
    fn read<T>(&self, f: impl FnOnce(&Saved) -> T) -> T {
        f(&self.0.lock().unwrap())
    }

    fn write<T>(&self, f: impl FnOnce(&mut Saved) -> T) -> T {
        f(&mut self.0.lock().unwrap())
    }

    /// Width and height in logical pixels, always inside the allowed range
    fn size(&self, k: &Kind) -> (u32, u32) {
        let (w, h) = match self.read(|s| s.sizes.get(k.label).copied()) {
            Some(Size::Pixels(w, h)) => (w, h),
            Some(Size::Scale(f)) => ((k.size.0 as f64 * f).round() as u32, (k.size.1 as f64 * f).round() as u32),
            None => k.size,
        };
        (w.clamp(k.width.0, k.width.1), h.clamp(k.height.0, k.height.1))
    }
}

/// Where every widget was when a size slider started moving
#[derive(Default)]
struct Resizing(Mutex<Option<HashMap<String, Rect>>>);

fn dir(app: &AppHandle) -> PathBuf {
    let d = app.path().app_config_dir().expect("no AppData folder");
    let _ = fs::create_dir_all(&d);
    d
}

fn read_json<T: for<'a> Deserialize<'a> + Default>(p: PathBuf) -> T {
    fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle) {
    let st = app.state::<SavedState>();
    let text = st.read(|s| serde_json::to_string_pretty(s).unwrap());
    // write a temp file, then rename, so a power cut cannot corrupt the state
    let (p, tmp) = (dir(app).join("state.json"), dir(app).join("state.tmp"));
    if fs::write(&tmp, text).is_ok() {
        let _ = fs::rename(tmp, p);
    }
}

fn load_config(app: &AppHandle) -> Config {
    read_json(dir(app).join("config.json"))
}

fn valid_user(u: &str) -> bool {
    !u.is_empty() && u.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// Page or Windows app a widget opens; None when it is not configured
fn profile_url(c: &Config, label: &str) -> Option<String> {
    let base = c.gitlab_url.trim_end_matches('/');
    match label {
        "github" if valid_user(&c.github_user) => Some(format!("https://github.com/{}", c.github_user)),
        "gitlab" if valid_user(&c.gitlab_user) && base.starts_with("https://") => {
            Some(format!("{base}/{}", c.gitlab_user))
        }
        "claude" => Some("https://claude.ai/settings/usage".into()),
        "clock" => Some("ms-clock:".into()),
        "battery" => Some("ms-settings:powersleep".into()),
        _ => None,
    }
}

#[tauri::command]
fn claude_usage(app: AppHandle) -> Result<String, String> {
    let p = app.path().home_dir().map_err(|e| e.to_string())?.join(".claude/usage-status.json");
    fs::read_to_string(p).map_err(|e| e.to_string())
}

const TOKEN: &str = "widgets/gitlab-token";

fn looks_like_token(s: &str) -> bool {
    (20..=300).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// GET a page as text. Errors are short codes that ui/widgets.js explains: "user", "token", "offline", "http 500"
fn get(url: &str, token: Option<&str>) -> Result<String, String> {
    // with a token: no redirects, so it never reaches another server
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .max_redirects(if token.is_some() { 0 } else { 5 })
        .build()
        .into();
    let mut req = agent.get(url).header("User-Agent", "desktop-widget");
    if let Some(t) = token {
        req = req.header("PRIVATE-TOKEN", t);
    }
    req.call().and_then(|mut r| r.body_mut().read_to_string()).map_err(|e| match e {
        ureq::Error::StatusCode(401 | 403) if token.is_some() => "token".into(),
        ureq::Error::StatusCode(404) => "user".into(),
        ureq::Error::StatusCode(n) => format!("http {n}"),
        _ => "offline".into(),
    })
}

/// Dates of my GitLab events since `after`, private projects included
fn gitlab_events(base: &str, token: &str, after: &str) -> Result<String, String> {
    let mut dates = Vec::new();
    for page in 1..=60 {
        let text = get(&format!("{base}/api/v4/events?after={after}&per_page=100&page={page}"), Some(token))?;
        let events: Vec<serde_json::Value> = serde_json::from_str(&text).map_err(|_| "unexpected answer")?;
        for e in &events {
            if !matches!(e["action_name"].as_str(), Some("joined" | "left")) {
                dates.push(e["created_at"].clone());
            }
        }
        if events.len() < 100 {
            break;
        }
    }
    serde_json::to_string(&dates).map_err(|e| e.to_string())
}

#[tauri::command]
fn battery() -> Option<desktop::Battery> {
    desktop::battery()
}

/// Contribution days for `kind`; ui/widgets.js parses the result.
/// GitHub: HTML. GitLab: a list of event dates with a token, otherwise the public calendar JSON.
#[tauri::command]
async fn contributions(app: AppHandle, kind: String, after: String) -> Result<String, String> {
    if after.len() != 10 || !after.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("bad date".into());
    }
    let c = load_config(&app);
    profile_url(&c, &kind).ok_or("config")?;
    let base = c.gitlab_url.trim_end_matches('/').to_string();
    tauri::async_runtime::spawn_blocking(move || match kind.as_str() {
        "github" => get(&format!("https://github.com/users/{}/contributions", c.github_user), None),
        "gitlab" => match desktop::read_secret(TOKEN) {
            Some(token) => gitlab_events(&base, &token, &after),
            None => get(&format!("{base}/users/{}/calendar.json", c.gitlab_user), None),
        },
        _ => Err("config".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_page(app: AppHandle, kind: String) {
    if let Some(u) = profile_url(&load_config(&app), &kind) {
        desktop::open(&u);
    }
}

// ---------- Settings window ----------

/// `page`: a widget label, "style" or "general"
fn show_settings(app: &AppHandle, page: &str) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = app.emit_to("settings", "page", page);
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    // creating a window inside an event handler or command can deadlock on Windows, so use another thread
    let (app, page) = (app.clone(), page.to_string());
    std::thread::spawn(move || {
        let room = app.primary_monitor().ok().flatten().map_or(720.0, |m| m.size().height as f64 / m.scale_factor() - 110.0);
        let _ = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("settings.html".into()))
            .title("Widgets")
            .initialization_script(format!("window.__PAGE = {};", serde_json::to_string(&page).unwrap()))
            .inner_size(780.0, room.min(680.0))
            .resizable(false)
            .maximizable(false)
            .center()
            .build();
    });
}

#[tauri::command]
fn open_settings(app: AppHandle, page: String) {
    show_settings(&app, &page);
}

#[tauri::command]
fn open_token_page(url: String) {
    let base = url.trim_end_matches('/');
    if base.starts_with("https://") {
        desktop::open(&format!("{base}/-/user_settings/personal_access_tokens"));
    }
}

#[derive(Serialize)]
struct Settings {
    kinds: &'static [Kind],
    sizes: HashMap<&'static str, (u32, u32)>,
    accounts: Config,
    hidden: Vec<String>,
    locked: bool,
    autostart: bool,
    has_token: bool,
    version: String,
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Settings {
    let st = app.state::<SavedState>();
    let (hidden, locked) = st.read(|s| (s.hidden.clone(), s.locked));
    Settings {
        kinds: &WIDGETS,
        sizes: WIDGETS.iter().map(|k| (k.label, st.size(k))).collect(),
        accounts: load_config(&app),
        hidden,
        locked,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        has_token: desktop::read_secret(TOKEN).is_some(),
        version: app.package_info().version.to_string(),
    }
}

/// Validate, try a new token against GitLab, and only then save
#[tauri::command]
async fn save_accounts(app: AppHandle, accounts: Config, token: String) -> Result<(), String> {
    let c = Config {
        github_user: accounts.github_user.trim().into(),
        gitlab_url: accounts.gitlab_url.trim().trim_end_matches('/').into(),
        gitlab_user: accounts.gitlab_user.trim().into(),
    };
    let token = token.trim().to_string();
    if !c.github_user.is_empty() && !valid_user(&c.github_user) {
        return Err("Check the GitHub username.".into());
    }
    if !c.gitlab_user.is_empty() && !valid_user(&c.gitlab_user) {
        return Err("Check the GitLab username.".into());
    }
    if !c.gitlab_url.is_empty() && !c.gitlab_url.starts_with("https://") {
        return Err("The GitLab address must start with https://".into());
    }
    if !token.is_empty() {
        if c.gitlab_url.is_empty() {
            return Err("Add the GitLab address first.".into());
        }
        if !looks_like_token(&token) {
            return Err("That does not look like a GitLab token.".into());
        }
        let (base, t) = (c.gitlab_url.clone(), token.clone());
        tauri::async_runtime::spawn_blocking(move || gitlab_events(&base, &t, "2100-01-01"))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| match e.as_str() {
                "token" => "GitLab rejected the token. Check that it has read_user and has not expired.".into(),
                "offline" => "Could not reach GitLab. Check the address and your connection.".into(),
                _ => format!("GitLab did not accept the request ({e})."),
            })?;
        desktop::save_secret(TOKEN, &token)?;
    } else if load_config(&app).gitlab_url.trim_end_matches('/') != c.gitlab_url {
        desktop::delete_secret(TOKEN); // never send an old token to a different server
    }
    fs::write(dir(&app).join("config.json"), serde_json::to_string_pretty(&c).unwrap()).map_err(|e| e.to_string())?;
    let _ = app.emit("refresh", true);
    Ok(())
}

#[tauri::command]
fn remove_token(app: AppHandle) {
    desktop::delete_secret(TOKEN);
    let _ = app.emit("refresh", true);
}

#[tauri::command]
fn set_visible(app: AppHandle, label: String, on: bool) {
    let (Some(k), Some(w)) = (kind(&label), app.get_webview_window(&label)) else { return };
    if let Ok(h) = w.hwnd() {
        desktop::show(h.0 as isize, on);
    }
    app.state::<SavedState>().write(|s| {
        s.hidden.retain(|h| h != k.label);
        if !on {
            s.hidden.push(label);
        }
    });
    save(&app);
    let _ = app.emit_to("settings", "changed", ());
}

#[tauri::command]
fn set_locked(app: AppHandle, on: bool) {
    app.state::<SavedState>().write(|s| s.locked = on);
    save(&app);
    let _ = app.emit_to("settings", "changed", ());
}

#[tauri::command]
fn get_look(app: AppHandle) -> Look {
    Look::load(&app)
}

/// Save the look. Widgets get it live through the "look" event sent by the Settings page.
#[tauri::command]
fn set_look(app: AppHandle, look: Look) -> Result<(), String> {
    fs::write(dir(&app).join("look.json"), serde_json::to_string_pretty(&look.checked()).unwrap())
        .map_err(|e| e.to_string())
}

/// Resize one widget while its slider moves; `done` when the slider is released
#[tauri::command]
fn set_size(app: AppHandle, label: String, width: u32, height: u32, done: bool) -> Result<(), String> {
    let k = kind(&label).ok_or("unknown widget")?;
    app.state::<SavedState>().write(|s| s.sizes.insert(label, Size::Pixels(width, height)));
    // always compute from where things were at the start, so sliding back restores the exact layout
    let start = {
        let st = app.state::<Resizing>();
        let mut st = st.0.lock().unwrap();
        let rects = st.get_or_insert_with(|| widget_rects(&app)).clone();
        if done {
            *st = None;
        }
        rects
    };
    resize(&app, k, &start).map_err(|e| e.to_string())?;
    if done {
        save(&app);
    }
    Ok(())
}

fn widget_rects(app: &AppHandle) -> HashMap<String, Rect> {
    let rect = |label: &str| {
        let w = app.get_webview_window(label)?;
        let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
        Some([p.x, p.y, s.width as i32, s.height as i32])
    };
    WIDGETS.iter().filter_map(|k| Some((k.label.to_string(), rect(k.label)?))).collect()
}

/// Give a widget its saved size, and move the visible widgets around it out of the way
fn resize(app: &AppHandle, k: &Kind, start: &HashMap<String, Rect>) -> tauri::Result<()> {
    let (Some(win), Some(&me)) = (app.get_webview_window(k.label), start.get(k.label)) else { return Ok(()) };
    let Some(m) = win.current_monitor()? else { return Ok(()) };
    let screen = [m.position().x, m.position().y, m.size().width as i32, m.size().height as i32];
    let st = app.state::<SavedState>();
    let (w, h) = st.size(k);
    let px = |v: u32| (v as f64 * m.scale_factor()).round() as i32;
    let size = (px(w), px(h));

    let hidden = st.read(|s| s.hidden.clone());
    let others: Vec<_> = start.iter().filter(|(l, _)| *l != k.label && !hidden.contains(l)).collect();
    let rects: Vec<Rect> = others.iter().map(|(_, r)| **r).collect();
    let (mine, moved) = layout::arrange(me, size, &rects, screen);
    win.set_size(PhysicalSize::new(size.0, size.1))?;
    win.set_position(PhysicalPosition::new(mine.0, mine.1))?;
    for ((label, _), (x, y)) in others.iter().zip(moved) {
        if let Some(o) = app.get_webview_window(label) {
            o.set_position(PhysicalPosition::new(x, y))?;
        }
    }
    Ok(())
}

/// Returns the real state afterwards
#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> bool {
    let al = app.autolaunch();
    let _ = if on { al.enable() } else { al.disable() };
    al.is_enabled().unwrap_or(false)
}

/// Default sizes, stacked in the top-right corner
#[tauri::command]
fn reset_layout(app: AppHandle) -> Result<(), String> {
    app.state::<SavedState>().write(|s| s.sizes.clear());
    for k in &WIDGETS {
        let Some(w) = app.get_webview_window(k.label) else { continue };
        let _ = w.set_size(LogicalSize::new(k.size.0, k.size.1));
        if let Some(p) = default_position(&w) {
            let _ = w.set_position(p);
        }
    }
    save(&app);
    let _ = app.emit_to("settings", "changed", ());
    Ok(())
}

fn default_position(win: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let m = win.primary_monitor().ok()??;
    let (f, p, s) = (m.scale_factor(), m.position(), m.size());
    let st = win.state::<SavedState>();
    let size = |l: &str| kind(l).map_or((0.0, 0.0), |k| { let (w, h) = st.size(k); (w as f64, h as f64) });
    let r = ROWS.iter().position(|row| row.contains(&win.label()))?;
    let above: f64 = ROWS[..r].iter().map(|row| row.iter().map(|l| size(l).1).fold(0.0, f64::max) + GAP).sum();
    let from_right: f64 = ROWS[r].iter().skip_while(|l| **l != win.label()).map(|l| size(l).0 + GAP).sum();
    let x = p.x + s.width as i32 - (from_right * f) as i32;
    let y = p.y + ((GAP + above) * f) as i32;
    Some(PhysicalPosition::new(x, y))
}

// ---------- Widgets ----------

#[tauri::command]
async fn wallpaper(window: WebviewWindow) -> Result<desktop::Wallpaper, String> {
    let (p, s) = (
        window.outer_position().map_err(|e| e.to_string())?,
        window.outer_size().map_err(|e| e.to_string())?,
    );
    let center = (p.x + s.width as i32 / 2, p.y + s.height as i32 / 2);
    tauri::async_runtime::spawn_blocking(move || desktop::wallpaper_at(center))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn wallpaper_image(window: WebviewWindow) -> Result<tauri::ipc::Response, String> {
    let w = wallpaper(window).await?;
    fs::read(&w.path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

fn on_screen(win: &WebviewWindow, (x, y): (i32, i32)) -> bool {
    win.available_monitors().unwrap_or_default().iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        x + 60 > p.x && y + 20 > p.y && x + 60 < p.x + s.width as i32 && y + 60 < p.y + s.height as i32
    })
}

/// Async commands: both calls below run a Windows loop until the mouse is released or the menu closes
#[tauri::command]
async fn start_drag(app: AppHandle, window: WebviewWindow, x: i32, y: i32) {
    if !app.state::<SavedState>().read(|s| s.locked) {
        *desktop::PRESSED.lock().unwrap() = Some((x, y));
        let _ = window.start_dragging();
    }
}

#[tauri::command]
async fn widget_menu(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let k = kind(window.label()).ok_or("unknown widget")?;
    let locked = app.state::<SavedState>().read(|s| s.locked);
    let item = |id: &str, text: &str| MenuItem::with_id(&app, format!("{id}:{}", k.label), text, true, None::<&str>);
    let menu = || -> tauri::Result<Menu<_>> {
        Menu::with_items(&app, &[
            &item("settings", &format!("{} settings", k.title))?,
            &item("refresh", "Refresh")?,
            &CheckMenuItem::with_id(&app, "lock:", "Lock positions", true, locked, None::<&str>)?,
            &PredefinedMenuItem::separator(&app)?,
            &item("hide", &format!("Hide {}", k.title))?,
        ])
    };
    menu().and_then(|m| window.popup_menu(&m)).map_err(|e| e.to_string())
}

/// Every menu item: ids are "action:widget"
fn on_menu(app: &AppHandle, id: &str) {
    let (action, label) = id.split_once(':').unwrap_or((id, ""));
    match action {
        "settings" => show_settings(app, label),
        "refresh" => {
            let _ = if label.is_empty() { app.emit("refresh", false) } else { app.emit_to(label, "refresh", false) };
        }
        "lock" => {
            let locked = app.state::<SavedState>().read(|s| s.locked);
            set_locked(app.clone(), !locked);
        }
        "hide" => set_visible(app.clone(), label.into(), false),
        "quit" => {
            save(app);
            app.exit(0);
        }
        _ => {}
    }
}

fn create_widget(app: &AppHandle, k: &Kind) -> tauri::Result<()> {
    let label = k.label;
    let st = app.state::<SavedState>();
    let (w, h) = st.size(k);
    let win = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(k.title)
        .inner_size(w as f64, h as f64)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()?;

    let (saved, hidden) = st.read(|s| (s.pos.get(label).copied(), s.hidden.iter().any(|h| h == label)));
    let pos = saved
        .filter(|&p| on_screen(&win, p))
        .map(|(x, y)| PhysicalPosition::new(x, y))
        .or_else(|| default_position(&win));
    if let Some(p) = pos {
        win.set_position(p)?;
    }
    desktop::pin(win.hwnd()?.0 as isize);

    let (a, w) = (app.clone(), win.clone());
    win.on_window_event(move |e| match e {
        WindowEvent::Moved(p) => {
            a.state::<SavedState>().write(|s| s.pos.insert(w.label().into(), (p.x, p.y)));
            let _ = w.emit_to(w.label(), "moved", ());
        }
        // Alt+F4 must not close a widget; quit from the tray icon
        WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
        _ => {}
    });
    if !hidden {
        desktop::show(win.hwnd()?.0 as isize, true);
    }
    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(app, &[
        &MenuItem::with_id(app, "settings:", "Settings", true, None::<&str>)?,
        &MenuItem::with_id(app, "refresh:", "Refresh", true, None::<&str>)?,
        &MenuItem::with_id(app, "quit:", "Quit", true, None::<&str>)?,
    ])?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("Widgets")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_settings(tray.app_handle(), "");
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_settings(app, "")))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            claude_usage, battery, contributions, open_page, wallpaper, wallpaper_image, open_settings, open_token_page,
            get_settings, save_accounts, remove_token, set_visible, set_autostart, reset_layout,
            get_look, set_look, set_size, set_locked, start_drag, widget_menu
        ])
        .setup(|app| {
            let h = app.handle().clone();
            app.manage(Resizing::default());
            app.manage(SavedState(Mutex::new(read_json(dir(&h).join("state.json")))));
            // First run of a release build: turn on start with Windows (can be turned off in the tray)
            if !cfg!(debug_assertions) && !h.state::<SavedState>().read(|s| s.autostart_asked) {
                let _ = h.autolaunch().enable();
                h.state::<SavedState>().write(|s| s.autostart_asked = true);
                save(&h);
            }
            for k in &WIDGETS {
                create_widget(&h, k)?;
            }
            desktop::keep_below_apps();
            build_tray(&h)?;
            desktop::exit_if_frozen();

            // Save positions when they change; restart if Explorer restarts (the old desktop window takes the widgets with it)
            std::thread::spawn(move || {
                let desk = desktop::progman();
                let mut last = String::new();
                loop {
                    std::thread::sleep(Duration::from_secs(3));
                    let mut pos: Vec<_> = h.state::<SavedState>().read(|s| s.pos.clone().into_iter().collect());
                    pos.sort();
                    let now = format!("{pos:?}");
                    if !last.is_empty() && now != last {
                        save(&h);
                    }
                    last = now;
                    let d = desktop::progman();
                    if d != 0 && d != desk {
                        std::thread::sleep(Duration::from_secs(2));
                        h.restart();
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not start widgets")
        .run(|_, e| {
            if let RunEvent::ExitRequested { code: None, api, .. } = e {
                api.prevent_exit();
            }
        });
}
