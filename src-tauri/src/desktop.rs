//! Direct Windows calls: pin windows to the desktop, find the wallpaper, open links.
use crate::layout::{self, Rect};
use serde::Serialize;
use std::{
    cell::Cell,
    sync::{
        atomic::{AtomicU64, Ordering::Relaxed},
        Mutex,
    },
    time::{Duration, Instant},
};
use windows::{
    core::{w, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST},
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        },
        System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
        System::SystemInformation::GetTickCount64,
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED,
        },
        UI::{
            Accessibility::{SetWinEventHook, HWINEVENTHOOK},
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{GetAsyncKeyState, VK_MENU},
            Shell::{
                Common::COMDLG_FILTERSPEC, DefSubclassProc, DesktopWallpaper, FileOpenDialog, IDesktopWallpaper,
                IFileOpenDialog, SetWindowSubclass, ShellExecuteW, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS,
                SIGDN_FILESYSPATH,
            },
            WindowsAndMessaging::*,
        },
    },
};

fn hwnd(h: isize) -> HWND {
    HWND(h as *mut _)
}

pub fn progman() -> isize {
    unsafe { FindWindowW(w!("Progman"), PCWSTR::null()) }.map(|h| h.0 as isize).unwrap_or(0)
}

/// Make the desktop own the widget: it stays just above the wallpaper and survives Win+D.
/// NOACTIVATE + TOOLWINDOW: clicks do not steal keyboard focus, and it stays out of Alt+Tab.
/// Call from the main thread, which owns the window.
pub fn pin(h: isize) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd(h), GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd(h), GWL_EXSTYLE, ex | (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize);
        SetWindowLongPtrW(hwnd(h), GWLP_HWNDPARENT, progman());
        let _ = SetWindowSubclass(hwnd(h), Some(snap_while_dragging), 1, 0);
    }
    PINNED.lock().unwrap().push(h);
}

/// Forget a widget that is about to close
pub fn unpin(h: isize) {
    PINNED.lock().unwrap().retain(|&p| p != h);
}

static PINNED: Mutex<Vec<isize>> = Mutex::new(Vec::new());

/// A copy, so the lock is never held while Windows calls back into us
fn pinned() -> Vec<isize> {
    PINNED.lock().unwrap().clone()
}

fn window_rect(h: HWND) -> Rect {
    let mut r = RECT::default();
    let _ = unsafe { GetWindowRect(h, &mut r) };
    [r.left, r.top, r.right - r.left, r.bottom - r.top]
}

/// Where the mouse was pressed inside the widget. The drag starts a moment later, when the mouse has already moved on.
pub static PRESSED: Mutex<Option<(i32, i32)>> = Mutex::new(None);

/// Until when window moves come from the user's drag, in milliseconds since Windows started
static DRAG_UNTIL: AtomicU64 = AtomicU64::new(0);

/// Windows also moves widgets by itself, when a monitor is unplugged. Those places must not be remembered.
pub fn dragging() -> bool {
    unsafe { GetTickCount64() < DRAG_UNTIL.load(Relaxed) }
}

/// Window procedure hook: while a widget is dragged, pull it to screen edges and other widgets. Alt turns this off.
unsafe extern "system" fn snap_while_dragging(h: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _: usize, _: usize) -> LRESULT {
    // where inside the window the mouse grabbed it; positions are computed from the mouse, or a snapped window would stick
    thread_local!(static GRAB: Cell<(i32, i32)> = const { Cell::new((0, 0)) });
    unsafe {
        match msg {
            WM_ENTERSIZEMOVE => DRAG_UNTIL.store(u64::MAX, Relaxed),
            WM_EXITSIZEMOVE => DRAG_UNTIL.store(GetTickCount64() + 500, Relaxed), // the last move may be reported late
            _ => {}
        }
        if msg == WM_ENTERSIZEMOVE || msg == WM_MOVING {
            let mut mouse = POINT::default();
            if GetCursorPos(&mut mouse).is_ok() {
                let [x, y, w, height] = window_rect(h);
                if msg == WM_ENTERSIZEMOVE {
                    let pressed = PRESSED.lock().unwrap().take();
                    GRAB.set(pressed.unwrap_or((mouse.x - x, mouse.y - y)));
                } else {
                    let (gx, gy) = GRAB.get();
                    let mut to = (mouse.x - gx, mouse.y - gy);
                    let mut m = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
                    let alt = GetAsyncKeyState(VK_MENU.0 as i32) < 0;
                    if !alt && GetMonitorInfoW(MonitorFromPoint(mouse, MONITOR_DEFAULTTONEAREST), &mut m).as_bool() {
                        let a = m.rcWork;
                        let others: Vec<Rect> = pinned()
                            .into_iter()
                            .map(hwnd)
                            .filter(|&o| o != h && IsWindowVisible(o).as_bool())
                            .map(window_rect)
                            .collect();
                        let px = |v: i32| v * GetDpiForWindow(h) as i32 / 96;
                        let area = [a.left, a.top, a.right - a.left, a.bottom - a.top];
                        to = layout::snap([to.0, to.1, w, height], area, &others, px(crate::GAP as i32), px(10));
                    }
                    *(lp.0 as *mut RECT) = RECT { left: to.0, top: to.1, right: to.0 + w, bottom: to.1 + height };
                    DefSubclassProc(h, msg, wp, lp);
                    return LRESULT(1);
                }
            }
        }
        DefSubclassProc(h, msg, wp, lp)
    }
}

fn to_bottom(h: isize) {
    unsafe {
        let _ = SetWindowPos(hwnd(h), Some(HWND_BOTTOM), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
}

/// After Win+D ends, Windows leaves widgets above other windows: push them down whenever an app gets focus.
/// Call from the main thread (the hook needs a message loop).
pub fn keep_below_apps() {
    unsafe extern "system" fn on_foreground(_: HWINEVENTHOOK, _: u32, fg: HWND, _: i32, _: i32, _: u32, _: u32) {
        let mut buf = [0u16; 64];
        let n = unsafe { GetClassNameW(fg, &mut buf) }.max(0) as usize;
        if !matches!(String::from_utf16_lossy(&buf[..n]).as_str(), "Progman" | "WorkerW") {
            for h in pinned() {
                to_bottom(h);
            }
        }
    }
    unsafe {
        SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_foreground), 0, 0, WINEVENT_OUTOFCONTEXT);
    }
}

/// The widgets belong to the desktop window, so if this app froze, Explorer's desktop would freeze with it.
/// Start again when a widget has not answered three times in a row (about 10 seconds).
pub fn restart_if_frozen() {
    let start = Instant::now();
    std::thread::spawn(move || {
        let mut missed = 0;
        while missed < 3 {
            std::thread::sleep(Duration::from_secs(1));
            // all widgets share one thread, so any of them will do; it may close while we look at it
            let Some(h) = pinned().into_iter().find(|&h| unsafe { IsWindow(Some(hwnd(h))) }.as_bool()) else { continue };
            let ok = unsafe { SendMessageTimeoutW(hwnd(h), WM_NULL, WPARAM(0), LPARAM(0), SMTO_NORMAL, 2500, None) };
            missed = if ok.0 == 0 { missed + 1 } else { 0 };
        }
        // not when it froze right after the start: it would only freeze again and again
        if start.elapsed() > Duration::from_secs(120) {
            if let Ok(exe) = std::env::current_exe() {
                let _ = std::process::Command::new(exe).args([AFTER, &std::process::id().to_string()]).spawn();
            }
        }
        std::process::exit(1);
    });
}

const AFTER: &str = "--after";

/// Started by an app that is about to end: wait for that, because only one may run
pub fn wait_for_old_app() {
    let mut args = std::env::args().skip_while(|a| a != AFTER).skip(1);
    let Some(id) = args.next().and_then(|a| a.parse().ok()) else { return };
    unsafe {
        if let Ok(old) = OpenProcess(PROCESS_SYNCHRONIZE, false, id) {
            WaitForSingleObject(old, 15_000);
            let _ = CloseHandle(old);
        }
    }
}

pub fn show(h: isize) {
    let _ = unsafe { ShowWindow(hwnd(h), SW_SHOWNOACTIVATE) };
    to_bottom(h);
}

pub fn open(url: &str) {
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL) };
}

/// Ask for an image, or for a folder; None when cancelled.
/// Uses its own thread, because the dialog needs another COM mode than the rest of the app.
pub fn pick(owner: isize, folder: bool) -> Option<String> {
    let ask = move || unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().ok()?;
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL).ok()?;
        let mode = if folder { FOS_PICKFOLDERS } else { FOS_FILEMUSTEXIST };
        dialog.SetOptions(dialog.GetOptions().ok()? | mode | FOS_FORCEFILESYSTEM).ok()?;
        if !folder {
            let images = w!("*.jpg;*.jpeg;*.png;*.webp;*.gif;*.bmp;*.avif");
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Images"), pszSpec: images }]).ok()?;
        }
        dialog.Show(Some(hwnd(owner))).ok()?;
        let path = dialog.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let text = path.to_string().ok();
        CoTaskMemFree(Some(path.0 as *const _));
        text
    };
    std::thread::spawn(ask).join().ok().flatten()
}

#[derive(Serialize)]
pub struct Wallpaper {
    pub path: String,
    modified: u64,
    /// monitor x, y, width, height in physical pixels
    screen: [i32; 4],
    /// 0 center, 1 tile, 2 stretch, 3 fit, 4 fill, 5 span
    fit: i32,
}

/// Wallpaper of the monitor containing (x, y); each monitor can have its own
pub fn wallpaper_at((x, y): (i32, i32)) -> Result<Wallpaper, String> {
    let run = || -> windows::core::Result<Option<(String, [i32; 4], i32)>> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let dw: IDesktopWallpaper = CoCreateInstance(&DesktopWallpaper, None, CLSCTX_ALL)?;
            let fit = dw.GetPosition()?.0;
            for i in 0..dw.GetMonitorDevicePathCount()? {
                let id = dw.GetMonitorDevicePathAt(i)?;
                let rect = dw.GetMonitorRECT(PCWSTR(id.0));
                let img = dw.GetWallpaper(PCWSTR(id.0));
                CoTaskMemFree(Some(id.0 as *const _));
                let (Ok(r), Ok(img)) = (rect, img) else { continue };
                let path = img.to_string().unwrap_or_default();
                CoTaskMemFree(Some(img.0 as *const _));
                if x >= r.left && x < r.right && y >= r.top && y < r.bottom {
                    return Ok(Some((path, [r.left, r.top, r.right - r.left, r.bottom - r.top], fit)));
                }
            }
            Ok(None)
        }
    };
    let (path, screen, fit) = run().map_err(|e| e.to_string())?.ok_or("off screen")?;
    let modified = std::fs::metadata(&path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    Ok(Wallpaper { path, modified, screen, fit })
}

/// Store a secret in Windows Credential Manager (encrypted for this Windows account)
pub fn save_secret(target: &str, secret: &str) -> Result<(), String> {
    let mut target: Vec<u16> = target.encode_utf16().chain([0]).collect();
    let mut blob: Vec<u8> = secret.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let cred = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(target.as_mut_ptr()),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    unsafe { CredWriteW(&cred, 0) }.map_err(|e| e.to_string())
}

pub fn read_secret(target: &str) -> Option<String> {
    let mut p: *mut CREDENTIALW = std::ptr::null_mut();
    unsafe {
        CredReadW(&HSTRING::from(target), CRED_TYPE_GENERIC, None, &mut p).ok()?;
        let c = &*p;
        let bytes = if c.CredentialBlobSize == 0 {
            &[][..]
        } else {
            std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize)
        };
        let text: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        CredFree(p as *const _);
        String::from_utf16(&text).ok().filter(|s| !s.is_empty())
    }
}

pub fn delete_secret(target: &str) {
    let _ = unsafe { CredDeleteW(&HSTRING::from(target), CRED_TYPE_GENERIC, None) };
}

#[derive(Serialize)]
pub struct Battery {
    percent: u8,
    plugged: bool,
    charging: bool,
    /// Windows' own estimate; None while plugged in or not known yet
    seconds_left: Option<u32>,
}

/// None on a PC without a battery
pub fn battery() -> Option<Battery> {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut s) }.ok()?;
    if s.BatteryLifePercent > 100 || s.BatteryFlag & 128 != 0 {
        return None;
    }
    Some(Battery {
        percent: s.BatteryLifePercent,
        plugged: s.ACLineStatus == 1,
        charging: s.BatteryFlag & 8 != 0,
        seconds_left: Some(s.BatteryLifeTime).filter(|&t| t != u32::MAX),
    })
}
