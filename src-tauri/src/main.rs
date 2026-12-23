#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod activity;
mod claude;
mod desktop;
mod layout;
mod old_name;
mod update;

use layout::Rect;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

/// A kind of widget. Sizes are logical pixels: the default, and the range of the sliders in Settings.
#[derive(Serialize)]
struct Kind {
    name: &'static str,
    title: &'static str,
    size: (u32, u32),
    width: (u32, u32),
    height: (u32, u32),
    /// Can be on the desktop more than once
    many: bool,
}

const KINDS: [Kind; 10] = [
    Kind { name: "claude", title: "Claude", size: (340, 176), width: (160, 520), height: (110, 360), many: false },
    Kind { name: "code", title: "Claude Code", size: (340, 176), width: (200, 900), height: (130, 320), many: false },
    Kind { name: "github", title: "GitHub", size: (340, 176), width: (200, 900), height: (130, 320), many: false },
    Kind { name: "gitlab", title: "GitLab", size: (340, 176), width: (200, 900), height: (130, 320), many: false },
    Kind { name: "clock", title: "Clock", size: (162, 162), width: (120, 400), height: (120, 400), many: false },
    Kind { name: "battery", title: "Battery", size: (162, 162), width: (130, 400), height: (120, 400), many: false },
    Kind { name: "photo", title: "Photo", size: (340, 226), width: (120, 900), height: (120, 700), many: true },
    Kind { name: "calendar", title: "Calendar", size: (340, 264), width: (200, 560), height: (190, 500), many: false },
    Kind { name: "countdown", title: "Countdown", size: (162, 162), width: (120, 500), height: (110, 320), many: true },
    Kind { name: "weather", title: "Weather", size: (340, 176), width: (150, 560), height: (110, 320), many: true },
];

/// The kind of a widget. Widget ids, which are also window labels, are "clock" or, when there can be many, "photo-2".
fn kind(id: &str) -> Option<&'static Kind> {
    let name = id.split('-').next()?;
    KINDS.iter().find(|k| k.name == name)
}

const GAP: f64 = 16.0;

/// Accounts, edited in the Settings window: %APPDATA%\io.github.tiendat13ns.agwidget\config.json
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
    /// "frosted" or "liquid"
    material: String,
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
            material: "frosted".into(),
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
        if self.material != "liquid" {
            self.material = "frosted".into();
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

/// Options of one widget, such as the date of a countdown. The names and defaults are in ui/widgets.js.
type Options = serde_json::Map<String, serde_json::Value>;

/// Written by the app: which widgets there are, and everything about them except the look.
/// The file does not exist until the user has chosen their first widgets (`first_run`).
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    widgets: Vec<String>,
    pos: HashMap<String, (i32, i32)>,
    sizes: HashMap<String, Size>,
    options: HashMap<String, Options>,
    hidden: Vec<String>,
    locked: bool,
    /// The version that ran last
    version: String,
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
    fn size(&self, id: &str, k: &Kind) -> (u32, u32) {
        let (w, h) = match self.read(|s| s.sizes.get(id).copied()) {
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
    if first_run(app) && st.read(|s| s.widgets.is_empty()) {
        return; // nothing chosen yet, so welcome the user again next time
    }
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
fn profile_url(c: &Config, kind: &str) -> Option<String> {
    let base = c.gitlab_url.trim_end_matches('/');
    match kind {
        "github" if valid_user(&c.github_user) => Some(format!("https://github.com/{}", c.github_user)),
        "gitlab" if valid_user(&c.gitlab_user) && base.starts_with("https://") => {
            Some(format!("{base}/{}", c.gitlab_user))
        }
        "claude" => Some("https://claude.ai/settings/usage".into()),
        "code" => Some("https://claude.ai/code".into()),
        "clock" => Some("ms-clock:".into()),
        "battery" => Some("ms-settings:powersleep".into()),
        "calendar" => Some("outlookcal:".into()),
        _ => None,
    }
}

#[tauri::command(async)]
fn claude_usage() -> Result<String, String> {
    claude::usage()
}

/// When messages were sent in Claude Code on this PC: [half hours since 1970, count]
#[tauri::command(async)]
fn claude_activity(app: AppHandle) -> Result<Vec<(u32, u32)>, String> {
    let sessions = claude::folder().ok_or("missing")?.join("projects");
    activity::activity(&sessions, &dir(&app).join("activity.json"))
}

/// (our plugin is on, Claude Code is on this PC)
#[tauri::command(async)]
fn claude_state() -> (bool, bool) {
    (claude::connected(), !claude::programs().is_empty())
}

/// Add our plugin to Claude Code, or take it out again. Errors: "missing", "old", or what Claude Code said
#[tauri::command(async)]
fn claude_connect(app: AppHandle, on: bool) -> Result<(), String> {
    let folder = dir(&app).join("claude-plugin");
    let done = if on { claude::connect(&folder) } else { claude::disconnect(&folder) };
    let _ = app.emit_to("claude", "refresh", true);
    done
}

const TOKEN: &str = "agwidget/gitlab-token";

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

fn options(app: &AppHandle, id: &str) -> Options {
    app.state::<SavedState>().read(|s| s.options.get(id).cloned()).unwrap_or_default()
}

#[tauri::command]
fn get_options(app: AppHandle, id: String) -> Options {
    options(&app, &id)
}

#[tauri::command]
fn set_options(app: AppHandle, id: String, options: Options) {
    app.state::<SavedState>().write(|s| s.options.insert(id.clone(), options));
    save(&app);
    let _ = app.emit_to(id, "refresh", true);
}

const IMAGES: [&str; 7] = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"];

fn is_image(p: &Path) -> bool {
    p.extension().is_some_and(|e| IMAGES.contains(&e.to_string_lossy().to_lowercase().as_str()))
}

/// The image a photo widget shows now: its file, or number `turn` of its folder (starting over at the end)
fn photo_file(o: &Options, turn: usize) -> Result<PathBuf, String> {
    let path = PathBuf::from(o.get("path").and_then(|p| p.as_str()).filter(|p| !p.is_empty()).ok_or("config")?);
    if !path.is_dir() {
        return if path.is_file() && is_image(&path) { Ok(path) } else { Err("missing".into()) };
    }
    let files = fs::read_dir(&path).map_err(|_| "missing")?.flatten().map(|f| f.path());
    let mut files: Vec<_> = files.filter(|p| is_image(p) && p.is_file()).collect();
    files.sort();
    let n = files.len().max(1);
    files.into_iter().nth(turn % n).ok_or("empty".into())
}

#[tauri::command(async)]
fn photo(app: AppHandle, id: String, turn: usize) -> Result<tauri::ipc::Response, String> {
    let p = photo_file(&options(&app, &id), turn)?;
    if fs::metadata(&p).map_err(|_| "missing")?.len() > 80_000_000 {
        return Err("too big".into());
    }
    fs::read(p).map(tauri::ipc::Response::new).map_err(|_| "missing".into())
}

#[tauri::command(async)]
fn pick_photo(window: WebviewWindow, folder: bool) -> Option<String> {
    desktop::pick(window.hwnd().ok()?.0 as isize, folder)
}

/// Forecast from Open-Meteo (free, no key) for the city chosen in Settings
#[tauri::command(async)]
fn weather(app: AppHandle, id: String) -> Result<String, String> {
    let (lat, lon) = coordinates(&options(&app, &id)).ok_or("config")?;
    get(&format!("https://api.open-meteo.com/v1/forecast?latitude={lat:.3}&longitude={lon:.3}&current=temperature_2m,weather_code,is_day\
        &daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=6"), None)
}

fn coordinates(o: &Options) -> Option<(f64, f64)> {
    let n = |k: &str| o.get(k).and_then(|v| v.as_f64());
    Some((n("lat")?, n("lon")?))
}

/// Cities with this name, as Open-Meteo returns them
#[tauri::command(async)]
fn find_city(name: String) -> Result<String, String> {
    let name: String = name.trim().bytes().take(120).map(|b| format!("%{b:02X}")).collect();
    get(&format!("https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&name={name}"), None)
}

/// Double-click on a widget
#[tauri::command(async)]
fn open_page(app: AppHandle, id: String) {
    let Some(k) = kind(&id) else { return };
    let o = options(&app, &id);
    let target = match k.name {
        "photo" => photo_file(&o, 0).ok().and_then(|_| o["path"].as_str().map(String::from)),
        "weather" => coordinates(&o).map(|(lat, lon)| format!("https://www.windy.com/?{lat:.3},{lon:.3},9")),
        name => profile_url(&load_config(&app), name),
    };
    match target {
        Some(t) => desktop::open(&t),
        None => show_settings(&app, &id),
    }
}

// ---------- Settings window ----------

/// `page`: a widget id, "style" or "general". Before the first widgets are chosen, this is the welcome window.
fn show_settings(app: &AppHandle, page: &str) {
    let welcome = first_run(app);
    let label = if welcome { "welcome" } else { "settings" };
    if let Some(w) = app.get_webview_window(label) {
        let _ = app.emit_to(label, "page", page);
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    // creating a window inside an event handler or command can deadlock on Windows, so use another thread
    let (app, page) = (app.clone(), page.to_string());
    std::thread::spawn(move || {
        let room = app.primary_monitor().ok().flatten().map_or(720.0, |m| m.size().height as f64 / m.scale_factor() - 110.0);
        let (title, size) = if welcome { ("Welcome to agwidget", (860.0, 590.0)) } else { ("agwidget", (780.0, 680.0)) };
        let win = WebviewWindowBuilder::new(&app, label, WebviewUrl::App(format!("{label}.html").into()))
            .title(title)
            .additional_browser_args(BROWSER)
            .initialization_script(format!("window.__PAGE = {};", serde_json::to_string(&page).unwrap()))
            .inner_size(size.0, room.min(size.1))
            .resizable(false)
            .maximizable(false)
            .center()
            .build();
        if let Ok(w) = win {
            revive(&w);
        }
    });
}

fn first_run(app: &AppHandle) -> bool {
    !dir(app).join("state.json").exists()
}

/// The end of the welcome window: the chosen kinds of widgets with their options
#[tauri::command(async)]
fn finish_welcome(app: AppHandle, widgets: Vec<(String, Options)>, autostart: bool) {
    let _one = CHANGING.lock().unwrap();
    if !first_run(&app) {
        return;
    }
    let chosen: Vec<_> = widgets
        .into_iter()
        .filter_map(|(name, o)| kind(&name).map(|k| (if k.many { format!("{}-1", k.name) } else { k.name.into() }, o)))
        .collect();
    app.state::<SavedState>().write(|s| {
        s.widgets = chosen.iter().map(|(id, _)| id.clone()).collect();
        s.options = chosen.iter().filter(|(_, o)| !o.is_empty()).cloned().collect();
    });
    // on or off as the user chose; a failure is not worth stopping for, Settings shows the real state
    set_autostart(app.clone(), autostart);
    save(&app);
    for (id, _) in &chosen {
        let _ = create_widget(&app, id, true);
    }
    save(&app);
    if let Some(w) = app.get_webview_window("welcome") {
        let _ = w.close();
    }
}

// ---------- Updates ----------

#[tauri::command]
fn update_state(app: AppHandle) -> update::State {
    update::state(&app)
}

/// Is there a newer version? Errors: "source" (this copy cannot update itself), "offline", or what went wrong
#[tauri::command(async)]
fn update_check(app: AppHandle) -> Result<bool, String> {
    if !update::installed() {
        return Err("source".into());
    }
    let found = update::check(&app, true)?;
    refresh_tray(&app);
    Ok(found)
}

#[tauri::command(async)]
fn update_install(app: AppHandle) {
    save(&app);
    update::install(&app);
}

#[tauri::command(async)]
fn update_later(app: AppHandle) {
    update::later(&app);
    refresh_tray(&app);
}

/// What is new in a version
#[tauri::command]
fn open_release(app: AppHandle) {
    let version = update::waiting(&app).unwrap_or(app.package_info().version.to_string());
    desktop::open(&format!("https://github.com/tiendat13ns/agwidget/releases/tag/v{version}"));
}

/// Look for a new version soon after the start, then every six hours
fn watch_updates(app: AppHandle) {
    update::clean();
    let version = app.package_info().version.to_string();
    let last = app.state::<SavedState>().write(|s| std::mem::replace(&mut s.version, version.clone()));
    if last != version && !first_run(&app) {
        save(&app);
        if !last.is_empty() && update::installed() {
            update::set(&app, update::State::Updated { version });
        }
    }
    if !update::installed() {
        return;
    }
    if app.autolaunch().is_enabled().unwrap_or(false) {
        let _ = app.autolaunch().enable(); // this copy, not one from another folder
    }
    std::thread::sleep(Duration::from_secs(20));
    loop {
        if update::check(&app, false).is_ok() {
            refresh_tray(&app);
        }
        std::thread::sleep(Duration::from_secs(6 * 3600));
    }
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
    widgets: Vec<String>,
    sizes: HashMap<String, (u32, u32)>,
    options: HashMap<String, Options>,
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
    let (widgets, options, hidden, locked) =
        st.read(|s| (s.widgets.clone(), s.options.clone(), s.hidden.clone(), s.locked));
    Settings {
        kinds: &KINDS,
        sizes: widgets.iter().filter_map(|id| Some((id.clone(), st.size(id, kind(id)?)))).collect(),
        widgets,
        options,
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

/// One change to the list of widgets at a time. Never lock it on the main thread: creating a window waits for that thread.
static CHANGING: Mutex<()> = Mutex::new(());

fn changed(app: &AppHandle) {
    save(app);
    let _ = app.emit_to("settings", "changed", ());
}

/// A hidden widget has no window, so it uses no memory
#[tauri::command(async)]
fn set_visible(app: AppHandle, id: String, on: bool) -> Result<(), String> {
    let _one = CHANGING.lock().unwrap();
    let known = app.state::<SavedState>().write(|s| {
        s.hidden.retain(|h| *h != id);
        if !on {
            s.hidden.push(id.clone());
        }
        s.widgets.contains(&id)
    });
    let done = if !on {
        close_widget(&app, &id);
        Ok(())
    } else if known && app.get_webview_window(&id).is_none() {
        create_widget(&app, &id, true).map_err(|e| e.to_string())
    } else {
        Ok(())
    };
    changed(&app);
    done
}

/// Returns the id of the new widget
#[tauri::command(async)]
fn add_widget(app: AppHandle, name: String) -> Result<String, String> {
    let _one = CHANGING.lock().unwrap();
    let k = KINDS.iter().find(|k| k.name == name).ok_or("unknown widget")?;
    let id = app.state::<SavedState>().write(|s| {
        let id = if k.many {
            (1..).map(|n| format!("{name}-{n}")).find(|id| !s.widgets.contains(id)).unwrap()
        } else {
            name
        };
        if !s.widgets.contains(&id) {
            s.widgets.push(id.clone());
        }
        s.hidden.retain(|h| *h != id);
        id
    });
    if app.get_webview_window(&id).is_none() {
        create_widget(&app, &id, true).map_err(|e| e.to_string())?;
    }
    changed(&app);
    Ok(id)
}

#[tauri::command(async)]
fn remove_widget(app: AppHandle, id: String) {
    let _one = CHANGING.lock().unwrap();
    close_widget(&app, &id);
    app.state::<SavedState>().write(|s| {
        s.widgets.retain(|w| *w != id);
        s.hidden.retain(|w| *w != id);
        s.pos.remove(&id);
        s.sizes.remove(&id);
        s.options.remove(&id);
    });
    changed(&app);
}

#[tauri::command]
fn set_locked(app: AppHandle, on: bool) {
    app.state::<SavedState>().write(|s| s.locked = on);
    changed(&app);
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
fn set_size(app: AppHandle, id: String, width: u32, height: u32, done: bool) -> Result<(), String> {
    app.state::<SavedState>().write(|s| s.sizes.insert(id.clone(), Size::Pixels(width, height)));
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
    resize(&app, &id, &start).map_err(|e| e.to_string())?;
    if done {
        save(&app);
    }
    Ok(())
}

fn widget_rects(app: &AppHandle) -> HashMap<String, Rect> {
    let rect = |id: &str| {
        let w = app.get_webview_window(id)?;
        let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
        Some([p.x, p.y, s.width as i32, s.height as i32])
    };
    let ids = app.state::<SavedState>().read(|s| s.widgets.clone());
    ids.into_iter().filter_map(|id| rect(&id).map(|r| (id, r))).collect()
}

/// Give a widget its saved size, and move the widgets around it out of the way
fn resize(app: &AppHandle, id: &str, start: &HashMap<String, Rect>) -> tauri::Result<()> {
    let (Some(k), Some(win), Some(&me)) = (kind(id), app.get_webview_window(id), start.get(id)) else { return Ok(()) };
    let Some(m) = win.current_monitor()? else { return Ok(()) };
    let screen = [m.position().x, m.position().y, m.size().width as i32, m.size().height as i32];
    let (w, h) = app.state::<SavedState>().size(id, k);
    let px = |v: u32| (v as f64 * m.scale_factor()).round() as i32;
    let size = (px(w), px(h));

    let others: Vec<_> = start.iter().filter(|(l, _)| *l != id).collect();
    let rects: Vec<Rect> = others.iter().map(|(_, r)| **r).collect();
    let (mine, moved) = layout::arrange(me, size, &rects, screen);
    win.set_size(PhysicalSize::new(size.0, size.1))?;
    let st = app.state::<SavedState>();
    win.set_position(PhysicalPosition::new(mine.0, mine.1))?;
    st.write(|s| s.pos.insert(id.into(), mine));
    for ((label, _), (x, y)) in others.iter().zip(moved) {
        if let Some(o) = app.get_webview_window(label) {
            o.set_position(PhysicalPosition::new(x, y))?;
            st.write(|s| s.pos.insert(label.to_string(), (x, y)));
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

/// Default sizes, one below the other from the top-right corner
#[tauri::command]
fn reset_layout(app: AppHandle) -> Result<(), String> {
    let ids = app.state::<SavedState>().write(|s| {
        s.sizes.clear();
        s.pos.clear();
        s.widgets.clone()
    });
    let mut placed = Vec::new();
    for id in &ids {
        let (Some(k), Some(w)) = (kind(id), app.get_webview_window(id)) else { continue };
        let Some((size, (x, y))) = free_spot(&app, k.size, &placed) else { continue };
        let _ = w.set_size(PhysicalSize::new(size.0, size.1));
        let _ = w.set_position(PhysicalPosition::new(x, y));
        app.state::<SavedState>().write(|s| s.pos.insert(id.clone(), (x, y)));
        placed.push([x, y, size.0, size.1]);
    }
    changed(&app);
    Ok(())
}

/// Size in physical pixels and the first free position on the main monitor
fn free_spot(app: &AppHandle, size: (u32, u32), others: &[Rect]) -> Option<((i32, i32), (i32, i32))> {
    let m = app.primary_monitor().ok()??;
    let (area, px) = (m.work_area(), |v: f64| (v * m.scale_factor()).round() as i32);
    let size = (px(size.0 as f64), px(size.1 as f64));
    let screen = [area.position.x, area.position.y, area.size.width as i32, area.size.height as i32];
    Some((size, layout::place(size, others, screen, px(GAP))))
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

/// Every monitor, and its scale in percent
fn monitors(app: &AppHandle) -> Vec<(Rect, i32)> {
    let one = |m: &tauri::Monitor| {
        let (p, s) = (m.position(), m.size());
        ([p.x, p.y, s.width as i32, s.height as i32], (m.scale_factor() * 100.0) as i32)
    };
    app.available_monitors().unwrap_or_default().iter().map(one).collect()
}

/// A monitor was plugged in or unplugged, or its size or scale changed. The remembered places stay as they are.
fn settle(app: &AppHandle) {
    let _one = CHANGING.lock().unwrap();
    let Some(main) = app.primary_monitor().ok().flatten() else { return };
    let area = main.work_area();
    let area = [area.position.x, area.position.y, area.size.width as i32, area.size.height as i32];
    let screens: Vec<Rect> = monitors(app).into_iter().map(|m| m.0).collect();
    let mut now: Vec<_> = widget_rects(app).into_iter().collect();
    now.sort();
    let homes = app.state::<SavedState>().read(|s| s.pos.clone());
    let widgets: Vec<_> = now.iter().map(|(id, r)| (homes.get(id).copied().unwrap_or((r[0], r[1])), (r[2], r[3]))).collect();
    let gap = (GAP * main.scale_factor()).round() as i32;
    for ((id, r), (x, y)) in now.iter().zip(layout::settle(&widgets, &screens, area, gap)) {
        if let Some(w) = app.get_webview_window(id).filter(|_| (r[0], r[1]) != (x, y)) {
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
    }
}

/// When the web process behind a window ends, its page goes blank: load it again.
fn revive(win: &WebviewWindow) {
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler};
    let (w, last) = (win.clone(), Mutex::new(None::<Instant>));
    let _ = win.with_webview(move |page| unsafe {
        let Ok(core) = page.controller().CoreWebView2() else { return };
        let failed = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(a) = args {
                a.ProcessFailedKind(&mut kind)?;
            }
            // at once, but slowly when it keeps happening
            let again = last.lock().unwrap().replace(Instant::now()).is_some_and(|t| t.elapsed() < Duration::from_secs(60));
            let (w, wait) = (w.clone(), Duration::from_millis(if again { 30_000 } else { 500 }));
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                std::thread::spawn(move || {
                    std::thread::sleep(wait);
                    let _ = w.reload();
                });
            } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                // nothing can be drawn any more; every window reports it, but the first restart ends the app
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(2));
                    w.app_handle().restart();
                });
            }
            Ok(())
        }));
        let _ = core.add_ProcessFailed(&failed, &mut 0);
    });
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
    let item = |id: &str, text: &str| MenuItem::with_id(&app, format!("{id}:{}", window.label()), text, true, None::<&str>);
    let menu = || -> tauri::Result<Menu<_>> {
        let menu = Menu::with_items(&app, &[
            &item("settings", &format!("{} settings", k.title))?,
            &item("refresh", "Refresh")?,
            &CheckMenuItem::with_id(&app, "lock:", "Lock positions", true, locked, None::<&str>)?,
            &PredefinedMenuItem::separator(&app)?,
            &item("hide", &format!("Hide {}", k.title))?,
        ])?;
        if let Some(v) = update::waiting(&app) {
            menu.insert_items(&[&item("update", &format!("Update to {v}"))?, &PredefinedMenuItem::separator(&app)?], 0)?;
        }
        Ok(menu)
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
        "hide" => {
            let (app, id) = (app.clone(), label.to_string());
            std::thread::spawn(move || set_visible(app, id, false));
        }
        "update" => {
            show_settings(app, "general");
            let app = app.clone();
            std::thread::spawn(move || update_install(app));
        }
        "quit" => {
            save(app);
            app.exit(0);
        }
        _ => {}
    }
}

/// How WebView2 runs. Every window must pass the same text.
/// One process for all pages, and drawing without the graphics card, save about 120 MB with six widgets. Both were
/// measured to be as smooth. The first part is what Tauri would pass by itself.
const BROWSER: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --process-per-site --disable-gpu";

/// `new`: it was not on the desktop just now, so it must not cover another widget
fn create_widget(app: &AppHandle, id: &str, new: bool) -> tauri::Result<()> {
    let Some(k) = kind(id) else { return Ok(()) };
    let st = app.state::<SavedState>();
    let (w, h) = st.size(id, k);
    let others: Vec<Rect> = widget_rects(app).into_values().collect();
    let win = WebviewWindowBuilder::new(app, id, WebviewUrl::App("index.html".into()))
        .title(k.title)
        .additional_browser_args(BROWSER)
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

    let spot = free_spot(app, (w, h), &others);
    let covers = |(x, y): (i32, i32)| {
        spot.is_some_and(|((w, h), _)| others.iter().any(|o| layout::touches(&[x, y, w, h], o)))
    };
    let screens: Vec<Rect> = monitors(app).into_iter().map(|m| m.0).collect();
    let pos = st
        .read(|s| s.pos.get(id).copied())
        .filter(|&p| layout::visible(p, &screens) && !(new && covers(p)))
        .or(spot.map(|(_, p)| p));
    if let Some((x, y)) = pos {
        win.set_position(PhysicalPosition::new(x, y))?;
        // a place on a monitor that is not there now stays remembered
        st.write(|s| {
            if new || !s.pos.contains_key(id) {
                s.pos.insert(id.into(), (x, y));
            }
        });
    }
    revive(&win);

    let (a, w) = (app.clone(), win.clone());
    win.on_window_event(move |e| match e {
        WindowEvent::Moved(p) => {
            if desktop::dragging() {
                a.state::<SavedState>().write(|s| s.pos.insert(w.label().into(), (p.x, p.y)));
            }
            let _ = w.emit_to(w.label(), "moved", ());
        }
        // Alt+F4 must not close a widget; quit from the tray icon
        WindowEvent::CloseRequested { api, .. } => api.prevent_close(),
        _ => {}
    });
    let h = win.hwnd()?.0 as isize;
    app.run_on_main_thread(move || {
        desktop::pin(h);
        desktop::show(h);
    })
}

/// Not on the main thread, because it waits until the window is gone
fn close_widget(app: &AppHandle, id: &str) {
    let Some(w) = app.get_webview_window(id) else { return };
    let _ = app.emit_to(id, "leave", ());
    std::thread::sleep(Duration::from_millis(170)); // the animation in ui/app.js
    if let Ok(h) = w.hwnd() {
        desktop::unpin(h.0 as isize);
    }
    let _ = w.destroy();
    for _ in 0..100 {
        if app.get_webview_window(id).is_none() {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(app, &[&item("settings:", "Settings")?, &item("refresh:", "Refresh")?, &item("quit:", "Quit")?])?;
    if let Some(v) = update::waiting(app) {
        menu.insert_items(&[&item("update:", &format!("Update to {v}"))?, &PredefinedMenuItem::separator(app)?], 0)?;
    }
    Ok(menu)
}

/// Show or hide the update in the menu of the tray icon
fn refresh_tray(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id("main"), tray_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app)?;
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("agwidget")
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
    desktop::wait_for_old_app();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_settings(app, "")))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            claude_usage, claude_activity, claude_state, claude_connect, battery, contributions, open_page, wallpaper, wallpaper_image, open_settings, open_token_page,
            get_settings, save_accounts, remove_token, set_visible, add_widget, remove_widget, set_autostart, reset_layout,
            get_options, set_options, photo, pick_photo, weather, find_city,
            finish_welcome, update_state, update_check, update_install, update_later, open_release,
            get_look, set_look, set_size, set_locked, start_drag, widget_menu
        ])
        .setup(|app| {
            let h = app.handle().clone();
            old_name::take_over(&h, TOKEN);
            app.manage(Resizing::default());
            app.manage(update::Updates::default());
            app.manage(SavedState(Mutex::new(read_json(dir(&h).join("state.json")))));
            for id in h.state::<SavedState>().read(|s| s.widgets.iter().filter(|id| !s.hidden.contains(id)).cloned().collect::<Vec<_>>()) {
                create_widget(&h, &id, false)?;
            }
            desktop::keep_below_apps();
            let plugin = dir(&h).join("claude-plugin");
            std::thread::spawn(move || if claude::connected() && plugin.is_dir() { claude::write_plugin(&plugin) } else { Ok(()) });
            build_tray(&h)?;
            if first_run(&h) {
                show_settings(&h, "");
            }
            let a = h.clone();
            std::thread::spawn(move || watch_updates(a));
            desktop::restart_if_frozen();

            // Save positions when they change; put widgets back when monitors change; restart if Explorer restarts (the old desktop window takes the widgets with it)
            std::thread::spawn(move || {
                let desk = desktop::progman();
                let mut last = String::new();
                let mut screens = [monitors(&h), monitors(&h)]; // settled for, and seen last time
                loop {
                    std::thread::sleep(Duration::from_secs(3));
                    let now = monitors(&h);
                    // none while the PC sleeps; twice the same, because a change comes in steps
                    if !now.is_empty() && now == screens[1] && now != screens[0] {
                        settle(&h);
                        screens[0] = now.clone();
                    }
                    screens[1] = now;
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
        .expect("could not start agwidget")
        .run(|_, e| {
            if let RunEvent::ExitRequested { code: None, api, .. } = e {
                api.prevent_exit();
            }
        });
}
