//! Direct Windows calls: pin windows to the desktop, find the wallpaper, open links.
use serde::Serialize;
use std::{sync::Mutex, time::Duration};
use windows::{
    core::{w, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        },
        System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
        System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED},
        UI::{
            Accessibility::{SetWinEventHook, HWINEVENTHOOK},
            Shell::{DesktopWallpaper, IDesktopWallpaper, ShellExecuteW},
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
pub fn pin(h: isize) {
    unsafe {
        let ex = GetWindowLongPtrW(hwnd(h), GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd(h), GWL_EXSTYLE, ex | (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize);
        SetWindowLongPtrW(hwnd(h), GWLP_HWNDPARENT, progman());
    }
    PINNED.lock().unwrap().push(h);
}

static PINNED: Mutex<Vec<isize>> = Mutex::new(Vec::new());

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
            for &h in PINNED.lock().unwrap().iter() {
                to_bottom(h);
            }
        }
    }
    unsafe {
        SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(on_foreground), 0, 0, WINEVENT_OUTOFCONTEXT);
    }
}

/// The widgets belong to the desktop window, so if this app froze, Explorer's desktop would freeze with it.
/// Quit when a widget has not answered three times in a row (about 10 seconds).
pub fn exit_if_frozen() {
    let Some(&h) = PINNED.lock().unwrap().first() else { return };
    std::thread::spawn(move || {
        let mut missed = 0;
        while missed < 3 {
            std::thread::sleep(Duration::from_secs(1));
            let ok = unsafe { SendMessageTimeoutW(hwnd(h), WM_NULL, WPARAM(0), LPARAM(0), SMTO_NORMAL, 2500, None) };
            missed = if ok.0 == 0 { missed + 1 } else { 0 };
        }
        std::process::exit(1);
    });
}

pub fn show(h: isize, on: bool) {
    unsafe {
        let _ = ShowWindow(hwnd(h), if on { SW_SHOWNOACTIVATE } else { SW_HIDE });
    }
    if on {
        to_bottom(h);
    }
}

pub fn open(url: &str) {
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(url), None, None, SW_SHOWNORMAL) };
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
