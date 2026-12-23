//! Plan usage for the Claude widget. Claude Code knows it and hands it to plugins, so a small plugin of ours
//! (claude-plugin/ in this repo) saves it to a file. No login token or conversation is read.

use serde_json::Value;
use std::{
    env, fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

const PLUGIN: &str = "agwidget-usage";
const MARKET: &str = "agwidget";
/// The first version that installs a plugin and its marketplace in one command
const OLDEST: [u32; 3] = [2, 1, 292];

const FILES: [(&str, &str); 4] = [
    (".claude-plugin/marketplace.json", include_str!("../../claude-plugin/.claude-plugin/marketplace.json")),
    ("usage/.claude-plugin/plugin.json", include_str!("../../claude-plugin/usage/.claude-plugin/plugin.json")),
    ("usage/hooks/hooks.json", include_str!("../../claude-plugin/usage/hooks/hooks.json")),
    ("usage/hooks/register.js", include_str!("../../claude-plugin/usage/hooks/register.js")),
];

fn var(name: &str) -> Option<PathBuf> {
    env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn usage_file() -> Option<PathBuf> {
    Some(var("USERPROFILE")?.join(".claude/usage-status.json"))
}

pub fn usage() -> Result<String, String> {
    let p = usage_file().ok_or("no home folder")?;
    for _ in 0..4 {
        let text = fs::read_to_string(&p).map_err(|e| e.to_string())?;
        if serde_json::from_str::<Value>(&text).is_ok() {
            return Ok(text);
        }
        sleep(Duration::from_millis(60)); // Claude Code is writing it right now
    }
    Err("unreadable".into())
}

/// Where Claude Code keeps its settings and sessions
pub fn folder() -> Option<PathBuf> {
    var("CLAUDE_CONFIG_DIR").or_else(|| Some(var("USERPROFILE")?.join(".claude")))
}

pub fn connected() -> bool {
    folder().and_then(|d| fs::read_to_string(d.join("settings.json")).ok()).is_some_and(|s| is_enabled(&s))
}

fn is_enabled(settings: &str) -> bool {
    let id = format!("{PLUGIN}@{MARKET}");
    serde_json::from_str::<Value>(settings.trim_start_matches('\u{feff}')).is_ok_and(|v| v["enabledPlugins"][id] == true)
}

/// Every Claude Code on this PC: installed on its own, with npm, or inside an editor extension. They share one set of plugins.
pub fn programs() -> Vec<PathBuf> {
    let mut found = Vec::new();
    if let Some(home) = var("USERPROFILE") {
        found.push(home.join(".local/bin/claude.exe"));
    }
    for d in env::split_paths(&env::var_os("PATH").unwrap_or_default()) {
        // WindowsApps holds the chat app, which would open its window
        if d.is_absolute() && !d.to_string_lossy().contains("WindowsApps") {
            found.extend(["claude.exe", "claude.cmd"].map(|n| d.join(n)));
        }
    }
    if let Some(home) = var("USERPROFILE") {
        for editor in [".vscode", ".vscode-insiders", ".cursor", ".windsurf"] {
            let list = fs::read_dir(home.join(editor).join("extensions")).into_iter().flatten().flatten();
            let mut list: Vec<_> = list
                .filter(|e| e.file_name().to_string_lossy().starts_with("anthropic.claude-code-"))
                .map(|e| e.path())
                .collect();
            list.sort_by_key(|p| std::cmp::Reverse(version(&p.to_string_lossy())));
            found.extend(list.iter().map(|p| p.join("resources/native-binary/claude.exe")));
        }
    }
    found.retain(|p| p.is_file());
    found.dedup();
    found
}

/// The first x.y.z in a text
fn version(text: &str) -> Option<[u32; 3]> {
    text.split(|c: char| !c.is_ascii_digit() && c != '.').find_map(|word| {
        let n: Vec<u32> = word.split('.').map(|n| n.parse().ok()).collect::<Option<_>>()?;
        n.try_into().ok()
    })
}

/// Run without a console window; stop it after a minute
fn run(program: &Path, args: &[&str]) -> Result<String, String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000)
        .spawn()
        .map_err(|e| e.to_string())?;
    let start = Instant::now();
    while child.try_wait().map_err(|e| e.to_string())?.is_none() {
        if start.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            return Err("Claude Code did not answer".into());
        }
        sleep(Duration::from_millis(50));
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `claude plugin … --json` answers with one JSON object on its last line
fn answer(out: &str) -> Result<(), String> {
    let v: Value = out.trim().lines().last().and_then(|l| serde_json::from_str(l).ok()).ok_or("Claude Code gave no answer")?;
    if v["outcome"] == "ok" { Ok(()) } else { Err(v["message"].as_str().unwrap_or("Claude Code refused").into()) }
}

fn program() -> Result<PathBuf, String> {
    let all = programs();
    let new = |p: &&PathBuf| run(p, &["--version"]).is_ok_and(|v| v.contains("Claude Code") && version(&v) >= Some(OLDEST));
    all.iter().find(new).cloned().ok_or(if all.is_empty() { "missing" } else { "old" }.into())
}

/// Puts the plugin next to our settings. Claude Code loads it from there, so this also updates it.
pub fn write_plugin(folder: &Path) -> Result<(), String> {
    for (name, text) in FILES {
        let p = folder.join(name);
        if fs::read_to_string(&p).is_ok_and(|old| old == text) {
            continue;
        }
        fs::create_dir_all(p.parent().unwrap()).and_then(|_| fs::write(&p, text)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn connect(folder: &Path) -> Result<(), String> {
    let claude = program()?;
    write_plugin(folder)?;
    answer(&run(&claude, &["plugin", "install", PLUGIN, "--marketplace", &folder.to_string_lossy(), "--json"])?)
}

/// Removes everything `connect` added
pub fn disconnect(folder: &Path) -> Result<(), String> {
    answer(&run(&program()?, &["plugin", "marketplace", "remove", MARKET, "--json"])?)?;
    for (name, _) in FILES {
        let _ = fs::remove_file(folder.join(name));
    }
    for d in ["usage/.claude-plugin", "usage/hooks", "usage", ".claude-plugin", ""] {
        let _ = fs::remove_dir(folder.join(d)); // only when empty
    }
    if let Some(p) = usage_file() {
        let _ = fs::remove_file(p);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert_eq!(version("2.1.354 (Claude Code)"), Some([2, 1, 354]));
        assert_eq!(version("anthropic.claude-code-2.1.99-win32-x64"), Some([2, 1, 99]));
        assert_eq!(version("no version"), None);
        assert!(version("2.1.100") < Some(OLDEST) && version("2.2.0") > Some(OLDEST) && None < Some(OLDEST));
    }

    #[test]
    fn answers() {
        assert_eq!(answer("Installing\n{\"outcome\":\"ok\",\"message\":\"done\"}\n"), Ok(()));
        assert_eq!(answer("{\"outcome\":\"failed\",\"message\":\"blocked\"}"), Err("blocked".into()));
        assert!(answer("").is_err() && answer("not json").is_err());
    }

    #[test]
    fn enabled() {
        assert!(is_enabled("\u{feff}{\"enabledPlugins\":{\"agwidget-usage@agwidget\":true}}"));
        for s in ["{}", "", "{\"enabledPlugins\":{\"agwidget-usage@agwidget\":false}}", "{\"enabledPlugins\":{\"other@agwidget\":true}}"] {
            assert!(!is_enabled(s), "{s}");
        }
    }
}
