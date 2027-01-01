//! The apps that are open right now, to pick or suggest one in the editor.

use serde::Serialize;
use std::process::Command;

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct RunningApp {
    name: String,
    /// The window's title. Empty on macOS, which only shares titles with apps allowed to record the screen.
    title: String,
    pub path: String,
}

/// Runs off the main thread, since starting PowerShell takes a moment.
#[tauri::command(async)]
pub fn list_apps() -> Result<Vec<RunningApp>, String> {
    let mut apps = open_apps()?;
    apps.sort();
    apps.dedup();
    Ok(apps)
}

#[cfg(any(windows, target_os = "macos"))]
pub fn output_of(command: &mut Command) -> Result<String, String> {
    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Without a window of its own.
#[cfg(windows)]
pub fn powershell(script: &str) -> Command {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut command = Command::new("powershell.exe");
    command
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            script,
        ])
        .creation_flags(CREATE_NO_WINDOW);
    command
}

/// Every process with a window. One line each: name, title and path, separated by tabs.
#[cfg(windows)]
pub fn open_apps() -> Result<Vec<RunningApp>, String> {
    const SCRIPT: &str = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; \
        Get-Process | Where-Object MainWindowTitle | \
        ForEach-Object { \"$($_.ProcessName)`t$($_.MainWindowTitle -replace '\\s+', ' ')`t$($_.Path)\" }";

    let output = output_of(&mut powershell(SCRIPT))?;
    Ok(output.lines().filter_map(parse_windows_line).collect())
}

#[cfg(any(windows, test))]
fn parse_windows_line(line: &str) -> Option<RunningApp> {
    let mut parts = line.trim_end().split('\t');
    Some(RunningApp {
        name: parts.next().filter(|name| !name.is_empty())?.to_string(),
        title: parts.next()?.to_string(),
        path: parts.next().unwrap_or_default().to_string(),
    })
}

#[cfg(target_os = "macos")]
pub fn open_apps() -> Result<Vec<RunningApp>, String> {
    let output = output_of(Command::new("/bin/ps").args(["-axo", "comm="]))?;
    Ok(output.lines().filter_map(parse_mac_path).collect())
}

/// Only an app's own process counts, not the helpers inside its bundle or parts of the system.
#[cfg(any(target_os = "macos", test))]
fn parse_mac_path(executable: &str) -> Option<RunningApp> {
    let (bundle, inner) = executable.trim().split_once(".app/")?;
    let (folder, name) = bundle.rsplit_once('/')?;
    let is_main = inner
        .strip_prefix("Contents/MacOS/")
        .is_some_and(|file| !file.contains('/'));
    let is_app = folder.contains("/Applications")
        || folder == "/System/Library/CoreServices" && name == "Finder";
    (is_main && is_app).then(|| RunningApp {
        name: name.to_string(),
        title: String::new(),
        path: format!("{bundle}.app"),
    })
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn open_apps() -> Result<Vec<RunningApp>, String> {
    Err("Listing open apps only works on Windows and macOS".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_mac_app_and_skips_helpers() {
        let app =
            parse_mac_path("/Applications/Visual Studio Code.app/Contents/MacOS/Electron").unwrap();
        assert_eq!(app.name, "Visual Studio Code");
        assert_eq!(app.path, "/Applications/Visual Studio Code.app");
        assert!(
            parse_mac_path("/Applications/A.app/Contents/Frameworks/B.app/Contents/MacOS/B")
                .is_none()
        );
        assert!(
            parse_mac_path("/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock").is_none()
        );
        assert!(parse_mac_path("/usr/sbin/cron").is_none());
    }

    #[test]
    fn reads_a_windows_line() {
        let app =
            parse_windows_line("notepad\tnotes - Notepad\tC:\\Windows\\notepad.exe\r").unwrap();
        assert_eq!(app.title, "notes - Notepad");
        assert_eq!(app.path, "C:\\Windows\\notepad.exe");
        assert!(parse_windows_line("").is_none());
    }
}
