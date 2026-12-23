//! The app was called "widgets" before its first release. Take over what a copy from that time left behind.

use crate::desktop;
use auto_launch::{AutoLaunch, WindowsEnableMode};
use std::{fs, path::Path};
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

const FOLDER: &str = "local.widgets.desktop";

/// Run this before anything reads the settings or opens a window
pub fn take_over(app: &AppHandle, token: &str) {
    let (Ok(new), Ok(new_cache)) = (app.path().app_config_dir(), app.path().app_local_data_dir()) else { return };
    let (old, old_cache) = (new.with_file_name(FOLDER), new_cache.with_file_name(FOLDER));
    if !old.join("state.json").is_file() || new.join("state.json").exists() {
        return;
    }
    if let Some(secret) = desktop::read_secret("widgets/gitlab-token") {
        if desktop::read_secret(token).is_some() || desktop::save_secret(token, &secret).is_ok() {
            desktop::delete_secret("widgets/gitlab-token");
        }
    }
    let start = AutoLaunch::new("widgets", "", WindowsEnableMode::CurrentUser, &[] as &[&str]);
    if !start.is_enabled().unwrap_or(false) || app.autolaunch().enable().is_ok() {
        let _ = start.disable();
    }
    let _ = fs::rename(old_cache, new_cache); // what the pages remember, such as the last contributions
    move_files(&old, &new);
}

/// The plugin stays where it is, because Claude Code loads it from there
fn move_files(old: &Path, new: &Path) {
    let _ = fs::create_dir_all(new);
    // the state last: once it is moved, this is not done again
    for name in ["config.json", "look.json", "activity.json", "state.json"] {
        let _ = fs::rename(old.join(name), new.join(name));
    }
    let _ = fs::remove_dir(old); // only when empty
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_the_settings_and_leaves_the_plugin() {
        let root = std::env::temp_dir().join(format!("agwidget-old-{}", std::process::id()));
        let (old, new) = (root.join("old"), root.join("new"));
        fs::create_dir_all(old.join("claude-plugin")).unwrap();
        fs::write(old.join("state.json"), "state").unwrap();
        fs::write(old.join("look.json"), "look").unwrap();
        move_files(&old, &new);
        assert_eq!(fs::read_to_string(new.join("state.json")).unwrap(), "state");
        assert_eq!(fs::read_to_string(new.join("look.json")).unwrap(), "look");
        assert!(!old.join("state.json").exists() && old.join("claude-plugin").is_dir());
        fs::remove_dir(old.join("claude-plugin")).unwrap();
        move_files(&old, &new);
        assert!(!old.exists() && new.join("state.json").is_file());
        fs::remove_dir_all(root).unwrap();
    }
}
