#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod desktop;

use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap}, fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

const WIDGETS: [(&str, &str); 5] =
    [("claude", "Claude"), ("github", "GitHub"), ("gitlab", "GitLab"), ("clock", "Clock"), ("battery", "Battery")];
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
        if !hex(&self.tint) {
            self.tint.clear();
        }
        self.opacity = self.opacity.min(100);
        self.blur = self.blur.min(40);
        self.radius = self.radius.min(40);
        self.colors.retain(|k, v| WIDGETS.iter().any(|(l, _)| l == k) && hex(v));
        self
    }
}

/// Written by the app: positions, sizes and hidden widgets
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    pos: HashMap<String, (i32, i32)>,
    sizes: HashMap<String, f64>,
    hidden: Vec<String>,
    autostart_asked: bool,
}

/// Width and height at 100%
fn base_size(label: &str) -> (f64, f64) {
    match label {
        "clock" | "battery" => (162.0, 162.0),
        _ => (340.0, 176.0),
    }
}

struct SavedState(Mutex<Saved>);

impl SavedState {
    fn scale(&self, label: &str) -> f64 {
        self.0.lock().unwrap().sizes.get(label).copied().filter(|s| (0.8..=1.6).contains(s)).unwrap_or(1.0)
    }
}

/// x, y, width, height of every visible widget when a size slider started moving
#[derive(Default)]
struct Resizing(Mutex<Option<HashMap<String, [i32; 4]>>>);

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
    let text = serde_json::to_string_pretty(&*st.0.lock().unwrap()).unwrap();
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

/// Dates of my GitLab events since `after`, private projects included. The token only goes to `base` (no redirects).
fn gitlab_events(base: &str, token: &str, after: &str) -> Result<String, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .max_redirects(0)
        .build()
        .into();
    let mut dates = Vec::new();
    for page in 1..=60 {
        let url = format!("{base}/api/v4/events?after={after}&per_page=100&page={page}");
        let mut r = agent.get(&url).header("User-Agent", "desktop-widget").header("PRIVATE-TOKEN", token).call().map_err(
            |e| match e {
                ureq::Error::StatusCode(401 | 403) => "token".to_string(),
                e => e.to_string(),
            },
        )?;
        let text = r.body_mut().read_to_string().map_err(|e| e.to_string())?;
        let events: Vec<serde_json::Value> = serde_json::from_str(&text).map_err(|e| e.to_string())?;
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

/// Fetch the contributions of the calling widget; app.js parses the result.
/// GitHub: HTML. GitLab: a list of event dates with a token, otherwise the public calendar JSON.
#[tauri::command]
async fn contributions(app: AppHandle, window: WebviewWindow, after: String) -> Result<String, String> {
    if after.len() != 10 || !after.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("bad date".into());
    }
    let c = load_config(&app);
    let label = window.label().to_string();
    profile_url(&c, &label).ok_or("config")?;
    let base = c.gitlab_url.trim_end_matches('/').to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let url = match label.as_str() {
            "github" => format!("https://github.com/users/{}/contributions", c.github_user),
            "gitlab" => match desktop::read_secret(TOKEN) {
                Some(token) => return gitlab_events(&base, &token, &after),
                None => format!("{base}/users/{}/calendar.json", c.gitlab_user),
            },
            _ => return Err("config".into()),
        };
        let agent: ureq::Agent =
            ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).build().into();
        agent
            .get(&url)
            .header("User-Agent", "desktop-widget")
            .call()
            .and_then(|mut r| r.body_mut().read_to_string())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_page(app: AppHandle, window: WebviewWindow) {
    if let Some(u) = profile_url(&load_config(&app), window.label()) {
        desktop::open(&u);
    }
}

// ---------- Settings window ----------

fn show_settings(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    // creating a window inside an event handler or command can deadlock on Windows, so use another thread
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App("settings.html".into()))
            .title("Widgets")
            .inner_size(480.0, 706.0)
            .resizable(false)
            .maximizable(false)
            .center()
            .build();
    });
}

#[tauri::command]
fn open_settings(app: AppHandle) {
    show_settings(&app);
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
    accounts: Config,
    hidden: Vec<String>,
    sizes: HashMap<String, f64>,
    autostart: bool,
    has_token: bool,
}

#[tauri::command]
fn get_settings(app: AppHandle) -> Settings {
    // copy first: a lock taken inside the struct below would still be held when scale() locks again (deadlock)
    let hidden = app.state::<SavedState>().0.lock().unwrap().hidden.clone();
    Settings {
        accounts: load_config(&app),
        hidden,
        sizes: WIDGETS.iter().map(|(l, _)| (l.to_string(), app.state::<SavedState>().scale(l))).collect(),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        has_token: desktop::read_secret(TOKEN).is_some(),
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
                _ => format!("Could not reach GitLab: {e}"),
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
    if !WIDGETS.iter().any(|(l, _)| *l == label) {
        return;
    }
    if let Some(Ok(h)) = app.get_webview_window(&label).map(|w| w.hwnd()) {
        desktop::show(h.0 as isize, on);
    }
    {
        let st = app.state::<SavedState>();
        let mut s = st.0.lock().unwrap();
        s.hidden.retain(|h| *h != label);
        if !on {
            s.hidden.push(label);
        }
    }
    save(&app);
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

/// Resize one widget while its slider moves; `done` when the slider is released.
/// The widget keeps its top edge and its nearest side; widgets below it, or beside it on the growing side, move along.
#[tauri::command]
fn set_size(app: AppHandle, label: String, scale: f64, done: bool) -> Result<(), String> {
    if !WIDGETS.iter().any(|(l, _)| *l == label) || !(0.8..=1.6).contains(&scale) {
        return Err("bad size".into());
    }
    app.state::<SavedState>().0.lock().unwrap().sizes.insert(label.clone(), scale);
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
    resize(&app, &label, scale, &start).map_err(|e| e.to_string())?;
    if done {
        save(&app);
    }
    Ok(())
}

fn widget_rects(app: &AppHandle) -> HashMap<String, [i32; 4]> {
    let rect = |label: &str| {
        let w = app.get_webview_window(label)?;
        let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
        Some([p.x, p.y, s.width as i32, s.height as i32])
    };
    WIDGETS.iter().filter_map(|(l, _)| Some((l.to_string(), rect(l)?))).collect()
}

fn resize(app: &AppHandle, label: &str, scale: f64, start: &HashMap<String, [i32; 4]>) -> tauri::Result<()> {
    let (Some(win), Some(&[x, y, w, h])) = (app.get_webview_window(label), start.get(label)) else { return Ok(()) };
    let Some(m) = win.current_monitor()? else { return Ok(()) };
    let (left, top) = (m.position().x, m.position().y);
    let (right, bottom) = (left + m.size().width as i32, top + m.size().height as i32);
    let place = |win: &WebviewWindow, x: i32, y: i32, w: i32, h: i32| {
        win.set_position(PhysicalPosition::new(
            x.clamp(left, (right - w).max(left)),
            y.clamp(top, (bottom - h).max(top)),
        ))
    };
    let px = |v: f64| (v * scale * m.scale_factor()).round() as i32;
    let (bw, bh) = base_size(label);
    let (nw, nh) = (px(bw), px(bh));
    let grows_right = x - left <= right - x - w;
    let nx = if grows_right { x } else { x + w - nw };
    win.set_size(PhysicalSize::new(nw, nh))?;
    win.set_zoom(scale)?;
    place(&win, nx, y, nw, nh)?;
    for (other, &[ox, oy, ow, oh]) in start.iter().filter(|(l, _)| *l != label) {
        if ox < left || ox >= right {
            continue; // on another monitor
        }
        let same_column = ox < x + w && ox + ow > x;
        let same_row = oy < y + h && oy + oh > y;
        let to = if same_column && oy >= y + h {
            (ox, oy + nh - h)
        } else if same_row && grows_right && ox >= x + w {
            (ox + nw - w, oy)
        } else if same_row && !grows_right && ox + ow <= x {
            (ox - (nw - w), oy)
        } else {
            (ox, oy)
        };
        if let Some(o) = app.get_webview_window(other) {
            place(&o, to.0, to.1, ow, oh)?;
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

/// Everything back to 100% and stacked in the top-right corner
#[tauri::command]
fn reset_layout(app: AppHandle) -> Result<(), String> {
    app.state::<SavedState>().0.lock().unwrap().sizes.clear();
    let start = widget_rects(&app);
    for (label, _) in WIDGETS {
        resize(&app, label, 1.0, &start).map_err(|e| e.to_string())?;
        if let Some(w) = app.get_webview_window(label) {
            if let Some(p) = default_position(&w) {
                let _ = w.set_position(p);
            }
        }
    }
    save(&app);
    Ok(())
}

/// Stacked in the top-right corner of the primary monitor
fn default_position(win: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let m = win.primary_monitor().ok()??;
    let (f, p, s) = (m.scale_factor(), m.position(), m.size());
    let st = win.state::<SavedState>();
    let r = ROWS.iter().position(|row| row.contains(&win.label()))?;
    let height = |row: &[&str]| row.iter().map(|l| base_size(l).1 * st.scale(l)).fold(0.0, f64::max);
    let above: f64 = ROWS[..r].iter().map(|row| height(row) + GAP).sum();
    let from_right: f64 =
        ROWS[r].iter().skip_while(|l| **l != win.label()).map(|l| base_size(l).0 * st.scale(l) + GAP).sum();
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

fn create_widget(app: &AppHandle, i: usize) -> tauri::Result<()> {
    let (label, title) = WIDGETS[i];
    let scale = app.state::<SavedState>().scale(label);
    let win = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(base_size(label).0 * scale, base_size(label).1 * scale)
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
    win.set_zoom(scale)?;

    let st = app.state::<SavedState>();
    let (saved, hidden) = {
        let s = st.0.lock().unwrap();
        (s.pos.get(label).copied(), s.hidden.iter().any(|h| h == label))
    };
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
            a.state::<SavedState>().0.lock().unwrap().pos.insert(w.label().into(), (p.x, p.y));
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
        &MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?,
        &MenuItem::with_id(app, "refresh", "Refresh", true, None::<&str>)?,
        &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
    ])?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("Widgets")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_settings(tray.app_handle());
            }
        })
        .on_menu_event(|app, e| match e.id().as_ref() {
            "settings" => show_settings(app),
            "refresh" => {
                let _ = app.emit("refresh", false);
            }
            "quit" => {
                save(app);
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_settings(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .invoke_handler(tauri::generate_handler![
            claude_usage, battery, contributions, open_page, wallpaper, wallpaper_image, open_settings, open_token_page,
            get_settings, save_accounts, remove_token, set_visible, set_autostart, reset_layout,
            get_look, set_look, set_size
        ])
        .setup(|app| {
            let h = app.handle().clone();
            app.manage(Resizing::default());
            app.manage(SavedState(Mutex::new(read_json(dir(&h).join("state.json")))));
            // First run of a release build: turn on start with Windows (can be turned off in the tray)
            if !cfg!(debug_assertions) && !h.state::<SavedState>().0.lock().unwrap().autostart_asked {
                let _ = h.autolaunch().enable();
                h.state::<SavedState>().0.lock().unwrap().autostart_asked = true;
                save(&h);
            }
            for i in 0..WIDGETS.len() {
                create_widget(&h, i)?;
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
                    let now = format!("{:?}", {
                        let st = h.state::<SavedState>();
                        let s = st.0.lock().unwrap();
                        let mut v: Vec<_> = s.pos.clone().into_iter().collect();
                        v.sort();
                        v
                    });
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
