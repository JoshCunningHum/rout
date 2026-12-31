//! Running spaces: writes their scripts for `routd`, asks it to run them, and passes on how they are doing.
//! See docs/design/running.md.

use crate::{
    capture::{Result, text},
    detection::{PickBox, ask, cut, routd},
    screenshots::{file_of, is_id},
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader, ErrorKind},
    path::PathBuf,
    process::{Child, Stdio},
    sync::{Mutex, PoisonError},
    thread,
};
use tauri::{AppHandle, Emitter, Manager, State};

const STATUS: &str = "spaces-status";

/// Cut out of a screenshot, for the folder of the script.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    file: String,
    screenshot_id: String,
    target: PickBox,
}

/// The `routd watch` of this window.
#[derive(Default)]
pub struct Watcher(Mutex<Option<Child>>);

impl Watcher {
    fn stop(&self) {
        let child = self.0.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(mut child) = child {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// `routd` looks in the same place, see its process.rs.
fn folder_of(app: &AppHandle, id: &str) -> Result<PathBuf> {
    if !is_id(id) {
        return Err("This isn't a space".to_string());
    }
    let folder = app.path().app_data_dir().map_err(text)?;
    Ok(folder.join("scripts").join(id))
}

/// Only a name that can't point at another folder.
fn is_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

/// Starts a space, or replaces its script. Comes back when it runs, or with what is wrong.
#[tauri::command(async)]
pub fn start_space(
    app: AppHandle,
    id: String,
    version: String,
    code: String,
    pictures: Vec<Picture>,
) -> Result<()> {
    let space = folder_of(&app, &id)?;
    if !is_name(&version) {
        return Err("This isn't a version".to_string());
    }
    // Every version has a folder of its own, since the script that still runs needs its pictures.
    let folder = space.join(&version);
    fs::create_dir_all(&folder).map_err(text)?;
    for Picture {
        file,
        screenshot_id,
        target,
    } in pictures
    {
        if !file.strip_suffix(".png").is_some_and(is_name) {
            return Err("This isn't the name of a picture".to_string());
        }
        let part = cut(&file_of(&app, &screenshot_id)?, target)?;
        part.save(folder.join(file)).map_err(text)?;
    }
    fs::write(folder.join("space.ahk"), code).map_err(text)?;
    ask(&["run".into(), id.into(), version.into()]).map(drop)
}

#[tauri::command(async)]
pub fn stop_space(id: String) -> Result<()> {
    ask(&["stop".into(), id.into()]).map(drop)
}

/// Stops a space that is about to be deleted, and deletes its scripts.
#[tauri::command(async)]
pub fn forget_space(app: AppHandle, id: String) -> Result<()> {
    let folder = folder_of(&app, &id)?;
    stop_space(id)?;
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(text(error)),
        _ => Ok(()),
    }
}

/// After the panic key.
#[tauri::command(async)]
pub fn resume_spaces() -> Result<()> {
    ask(&["resume".into()]).map(drop)
}

/// Sends every change to the page, and null when `routd` was closed. Does nothing while it's already watching.
#[tauri::command(async)]
pub fn watch_spaces(app: AppHandle, watcher: State<Watcher>) -> Result<()> {
    let mut current = watcher.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(child) = current.as_mut()
        && child.try_wait().map_err(text)?.is_none()
    {
        return Ok(());
    }
    let mut child = routd()?
        .arg("watch")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(text)?;
    let output = child.stdout.take().ok_or("routd says nothing")?;
    *current = Some(child);
    let app = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(|line| line.ok()) {
            // The empty lines only check that somebody still listens.
            if let Ok(status) = serde_json::from_str::<Value>(&line) {
                let _ = app.emit(STATUS, status);
            }
        }
        let _ = app.emit(STATUS, Value::Null);
    });
    Ok(())
}

/// The spaces go on without the app.
pub fn stop_watching(app: &AppHandle) {
    app.state::<Watcher>().stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_stays_in_the_folder() {
        assert!(is_name("0b8f9f0e_5a0c-1"));
        for name in ["", "..", "a/b", "a\\b", "C:", "a.b", &"a".repeat(65)] {
            assert!(!is_name(name), "{name}");
        }
    }
}
