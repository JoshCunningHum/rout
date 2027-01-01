//! The icons of apps, by file name, such as `game.exe`. Only an app that is open can be found by its name, so what was
//! found stays in the app data folder. See docs/design/storage.md.

use crate::apps::{open_apps, output_of};
use crate::capture::{Result, text};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

/// PNG in base64, for the names that have one. Runs off the main thread, since it starts other programs.
#[tauri::command(async)]
pub fn app_icons(app: AppHandle, names: Vec<String>) -> Result<HashMap<String, String>> {
    let folder = app.path().app_data_dir().map_err(text)?.join("icons");
    // An imported space can have any text as the name of an app.
    let files: Vec<(String, PathBuf)> = names
        .into_iter()
        .filter(|name| is_file_name(name))
        .map(|name| {
            let file = folder.join(format!("{}.png", name.to_lowercase()));
            (name, file)
        })
        .collect();

    let missing: Vec<_> = files.iter().filter(|(_, file)| !file.exists()).collect();
    if !missing.is_empty() {
        fs::create_dir_all(&folder).map_err(text)?;
        let open = open_apps()?;
        let found: Vec<(&str, &Path)> = missing
            .into_iter()
            .filter_map(|(name, file)| {
                let path = open
                    .iter()
                    .map(|app| app.path.as_str())
                    .find(|path| file_name(path).to_lowercase() == name.to_lowercase())?;
                Some((path, file.as_path()))
            })
            .collect();
        if !found.is_empty() {
            save_icons(&found)?;
        }
    }

    Ok(files
        .into_iter()
        .filter_map(|(name, file)| Some((name, STANDARD.encode(fs::read(file).ok()?))))
        .collect())
}

fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// Never a way out of the folder.
fn is_file_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('.')
        && !name.contains(|one: char| one.is_control() || r#"/\:*?"<>|"#.contains(one))
}

/// Each app with the file for its icon. One that has no icon is left out.
#[cfg(windows)]
fn save_icons(apps: &[(&str, &Path)]) -> Result<()> {
    const SCRIPT: &str = "Add-Type -AssemblyName System.Drawing; \
        foreach ($line in $env:ROUT_ICONS -split \"`n\") { \
            $from, $to = $line -split \"`t\"; \
            try { \
                $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($from); \
                $icon.ToBitmap().Save($to, [System.Drawing.Imaging.ImageFormat]::Png) \
            } catch { } \
        }";
    // Not in the script, where a path would be read as code.
    let lines: Vec<String> = apps
        .iter()
        .map(|(from, to)| format!("{from}\t{}", to.display()))
        .collect();
    output_of(crate::apps::powershell(SCRIPT).env("ROUT_ICONS", lines.join("\n")))?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn save_icons(apps: &[(&str, &Path)]) -> Result<()> {
    use std::process::Command;

    for (from, to) in apps {
        let contents = Path::new(from).join("Contents");
        let Ok(name) = output_of(
            Command::new("/usr/bin/plutil")
                .args(["-extract", "CFBundleIconFile", "raw"])
                .arg(contents.join("Info.plist")),
        ) else {
            continue;
        };
        let name = name.trim();
        let icon = contents.join("Resources").join(format!(
            "{}.icns",
            name.strip_suffix(".icns").unwrap_or(name)
        ));
        if let Err(error) = output_of(
            Command::new("/usr/bin/sips")
                .args(["-s", "format", "png", "-Z", "64"])
                .arg(icon)
                .arg("--out")
                .arg(to),
        ) {
            tauri_plugin_log::log::warn!("{from} has no icon: {error}");
        }
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn save_icons(_: &[(&str, &Path)]) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_takes_file_names() {
        assert!(is_file_name("game.exe"));
        assert!(is_file_name("Visual Studio Code.app"));
        for name in ["", "..", "../a.exe", "a\\b.exe", "C:a.exe", "a\nb"] {
            assert!(!is_file_name(name), "{name}");
        }
    }

    #[test]
    fn finds_the_file_name_of_both_systems() {
        assert_eq!(file_name("C:\\Games\\game.exe"), "game.exe");
        assert_eq!(file_name("/Applications/Notes.app"), "Notes.app");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn saves_the_icon_of_an_app() {
        let file = std::env::temp_dir().join(format!("rout-icon-{}.png", std::process::id()));
        save_icons(&[("/System/Library/CoreServices/Finder.app", &file)]).unwrap();
        let bytes = fs::read(&file).unwrap();
        fs::remove_file(&file).unwrap();
        assert!(bytes.starts_with(b"\x89PNG"));
    }
}
