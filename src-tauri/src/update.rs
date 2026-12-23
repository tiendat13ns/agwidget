//! New versions, from the releases on GitHub. The app looks for one quietly; it downloads and installs only when the
//! user asks. GitHub gives the SHA-256 of every file, and a download that does not match it is thrown away.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

const REPO: &str = "tiendat13ns/agwidget";
/// Another address can be compiled in, to test an update without a release
const API: &str = match option_env!("AGWIDGET_TEST_API") {
    Some(a) => a,
    None => "https://api.github.com/repos/tiendat13ns/agwidget/releases/latest",
};

#[derive(Clone, Default, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum State {
    #[default]
    Idle,
    /// This version runs for the first time after an update
    Updated { version: String },
    Available { version: String },
    Downloading { version: String, percent: u64 },
    Installing { version: String },
    /// "offline", "damaged", or what went wrong
    Failed { version: String, error: String },
}

#[derive(Clone, Debug, PartialEq)]
struct Release {
    version: String,
    url: String,
    sha256: String,
    size: u64,
}

#[derive(Default)]
pub struct Updates {
    state: Mutex<State>,
    found: Mutex<Option<Release>>,
    /// The user closed the notice about this version; it comes back the next time the app starts
    later: Mutex<String>,
}

pub fn state(app: &AppHandle) -> State {
    app.state::<Updates>().state.lock().unwrap().clone()
}

pub fn set(app: &AppHandle, s: State) {
    *app.state::<Updates>().state.lock().unwrap() = s.clone();
    let _ = app.emit_to("settings", "update", s);
}

/// Only a copy from the installer can replace itself, not one built from source
pub fn installed() -> bool {
    std::env::current_exe().is_ok_and(|p| p.with_file_name("uninstall.exe").is_file())
}

/// The version waiting for the user, for the menus
pub fn waiting(app: &AppHandle) -> Option<String> {
    match state(app) {
        State::Available { version } => Some(version),
        _ => None,
    }
}

pub fn later(app: &AppHandle) {
    if let State::Available { version } | State::Failed { version, .. } = state(app) {
        *app.state::<Updates>().later.lock().unwrap() = version;
    }
    set(app, State::Idle);
}

fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut n = version.trim_start_matches('v').split('.').map(|p| p.parse().ok());
    let all = [n.next()??, n.next()??, n.next()??];
    n.next().is_none().then_some(all)
}

/// The installer in GitHub's answer, if it is newer than this version
fn newer(answer: &str, current: &str) -> Result<Option<Release>, String> {
    let r: serde_json::Value = serde_json::from_str(answer).map_err(|_| "unexpected answer")?;
    let version = numbers(r["tag_name"].as_str().unwrap_or("")).ok_or("unexpected answer")?;
    if Some(version) <= numbers(current) {
        return Ok(None);
    }
    let files = r["assets"].as_array().ok_or("unexpected answer")?;
    let file = files.iter().find(|f| f["name"].as_str().is_some_and(|n| n.ends_with("-setup.exe")));
    // the release is public before its files are uploaded
    let Some(file) = file else { return Ok(None) };
    let text = |k: &str| file[k].as_str().unwrap_or("").to_string();
    let sha256 = text("digest").strip_prefix("sha256:").filter(|d| d.len() == 64).ok_or("no checksum")?.to_lowercase();
    let url = text("browser_download_url");
    if option_env!("AGWIDGET_TEST_API").is_none() && !url.starts_with(&format!("https://github.com/{REPO}/releases/download/")) {
        return Err("unexpected address".into());
    }
    let [a, b, c] = version;
    Ok(Some(Release { version: format!("{a}.{b}.{c}"), url, sha256, size: file["size"].as_u64().unwrap_or(0) }))
}

/// Returns true when there is a newer version. `asked`: the user pressed the button, so show it even after "later".
pub fn check(app: &AppHandle, asked: bool) -> Result<bool, String> {
    if matches!(state(app), State::Downloading { .. } | State::Installing { .. }) {
        return Ok(true);
    }
    let found = match crate::get(API, None) {
        Ok(answer) => newer(&answer, &app.package_info().version.to_string())?,
        Err(e) if e == "user" => None, // 404: no release yet
        Err(e) => return Err(e),
    };
    let Some(release) = found else { return Ok(false) };
    let version = release.version.clone();
    let u = app.state::<Updates>();
    *u.found.lock().unwrap() = Some(release);
    let hidden = *u.later.lock().unwrap() == version;
    if asked || !hidden {
        set(app, State::Available { version });
    }
    Ok(true)
}

/// Download, check and start the installer. It closes this app, and starts the new one when it is done.
pub fn install(app: &AppHandle) {
    let Some(release) = app.state::<Updates>().found.lock().unwrap().clone() else { return };
    let version = release.version.clone();
    {
        let u = app.state::<Updates>();
        let mut s = u.state.lock().unwrap();
        if matches!(*s, State::Downloading { .. } | State::Installing { .. }) {
            return;
        }
        *s = State::Downloading { version: version.clone(), percent: 0 };
    }
    let progress = |percent| set(app, State::Downloading { version: version.clone(), percent });
    progress(0);
    let done = download(&release, &folder(), progress).and_then(|setup| {
        set(app, State::Installing { version: version.clone() });
        // /P: only a progress bar, no questions. /R: start the app again afterwards.
        std::process::Command::new(setup).args(["/P", "/R", "/UPDATE"]).spawn().map_err(|e| e.to_string())
    });
    // normally the installer ends this app within seconds
    let error = match done {
        Err(e) => e,
        Ok(mut setup) => match setup.wait() {
            Ok(code) => format!("the installer stopped ({})", code.code().unwrap_or(-1)),
            Err(e) => e.to_string(),
        },
    };
    set(app, State::Failed { version, error });
}

fn folder() -> PathBuf {
    std::env::temp_dir().join("agwidget-update")
}

/// Remove the installer of the last update
pub fn clean() {
    let _ = fs::remove_dir_all(folder());
}

fn download(r: &Release, folder: &Path, progress: impl Fn(u64)) -> Result<PathBuf, String> {
    let failed = |_| "offline".to_string();
    let _ = fs::remove_dir_all(folder);
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let path = folder.join(format!("agwidget-{}-setup.exe", r.version));
    let mut file = File::create(&path).map_err(|e| e.to_string())?;

    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_recv_body(Some(Duration::from_secs(1200)))
        .build()
        .into();
    let mut body = agent.get(&r.url).header("User-Agent", "desktop-widget").call().map_err(|_| "offline")?.into_body().into_reader();
    let (mut hash, mut have, mut shown, mut part) = (Sha256::new(), 0u64, 0, vec![0; 1 << 16]);
    loop {
        let n = body.read(&mut part).map_err(failed)?;
        if n == 0 {
            break;
        }
        have += n as u64;
        if have > r.size {
            break;
        }
        hash.update(&part[..n]);
        file.write_all(&part[..n]).map_err(|e| e.to_string())?;
        let percent = have * 100 / r.size.max(1);
        if percent > shown {
            shown = percent;
            progress(percent);
        }
    }
    drop(file);
    let sha256: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if have != r.size || sha256 != r.sha256 {
        let _ = fs::remove_file(&path);
        return Err("damaged".into());
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(tag: &str, name: &str, url: &str, digest: &str) -> String {
        serde_json::json!({ "tag_name": tag, "assets": [
            { "name": "notes.txt", "browser_download_url": "x", "digest": null, "size": 1 },
            { "name": name, "browser_download_url": url, "digest": digest, "size": 5 },
        ] })
        .to_string()
    }

    #[test]
    fn finds_only_newer_versions() {
        let url = "https://github.com/tiendat13ns/agwidget/releases/download/v0.10.0/agwidget-setup.exe";
        let sum = format!("sha256:{}", "AB".repeat(32));
        let get = |tag, current| newer(&answer(tag, "agwidget_0.10.0_x64-setup.exe", url, &sum), current);
        let r = get("v0.10.0", "0.9.3").unwrap().unwrap();
        assert_eq!((r.version.as_str(), r.sha256, r.size), ("0.10.0", "ab".repeat(32), 5));
        assert_eq!(get("v0.10.0", "0.10.0"), Ok(None));
        assert_eq!(get("v0.10.0", "0.11.0"), Ok(None));
        assert_eq!(get("v0.10.0", "1.0.0"), Ok(None));
        assert!(get("0.10.0", "0.9.9").unwrap().is_some());
        assert!(get("nightly", "0.9.9").is_err());
        assert!(newer("<html>", "0.1.0").is_err());
    }

    #[test]
    fn refuses_other_addresses_and_missing_checksums() {
        let good = format!("sha256:{}", "0".repeat(64));
        let url = "https://github.com/tiendat13ns/agwidget/releases/download/v9.0.0/a-setup.exe";
        assert!(newer(&answer("v9.0.0", "a-setup.exe", url, ""), "0.1.0").is_err());
        assert!(newer(&answer("v9.0.0", "a-setup.exe", "https://github.com/tiendat13ns.evil/a-setup.exe", &good), "0.1.0").is_err());
        assert_eq!(newer(&answer("v9.0.0", "a.zip", url, &good), "0.1.0"), Ok(None));
    }

    /// A tiny web server that sends `body` once
    fn serve(body: &'static [u8]) -> String {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = server.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut c, _) = server.accept().unwrap();
            let _ = c.read(&mut [0; 2048]);
            let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = c.write_all(body);
        });
        format!("http://{address}/a")
    }

    #[test]
    fn keeps_a_download_only_if_it_matches() {
        let folder = std::env::temp_dir().join(format!("agwidget-test-{}", std::process::id()));
        // sha256 of "hello"
        let sum = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
        let try_it = |body, size| {
            let r = Release { version: "1.2.3".into(), url: serve(body), sha256: sum.into(), size };
            download(&r, &folder, |_| ())
        };
        let path = try_it(b"hello", 5).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"hello");
        assert_eq!(path.file_name().unwrap(), "agwidget-1.2.3-setup.exe");
        assert_eq!(try_it(b"jello", 5), Err("damaged".into()));
        assert!(!path.exists());
        assert_eq!(try_it(b"hello, and more", 5), Err("damaged".into()));
        assert_eq!(try_it(b"hel", 5), Err("damaged".into()));
        fs::remove_dir_all(&folder).unwrap();
    }
}
