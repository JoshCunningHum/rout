//! Running spaces: writes their scripts for `routd`, asks it to run them, and passes on how they are doing.
//! See docs/design/running.md.

use crate::{
    capture::{Result, text},
    detection::{PickBox, ask, cut, routd},
    screenshots::{file_of, is_id},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, ErrorKind},
    path::PathBuf,
    process::{Child, Stdio},
    sync::{Mutex, PoisonError},
    thread,
};
use tauri::{AppHandle, Emitter, Manager, State};

const STATUS: &str = "spaces-status";
const LOG: &str = "space-log";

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

/// The `routd log` of the space that is open, with its id.
#[derive(Default)]
pub struct LogWatcher(Mutex<Option<(String, Child)>>);

fn end(mut child: Child) {
    let _ = child.kill();
    let _ = child.wait();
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

/// Slow mode: how long a script waits after each node, or nothing to turn it off. The script reads this while it runs.
#[tauri::command(async)]
pub fn set_slow(app: AppHandle, id: String, delay: Option<u32>) -> Result<()> {
    let folder = folder_of(&app, &id)?;
    // Next to the versions, so it stays when one replaces another.
    let file = folder.join("slow");
    if let Some(delay) = delay {
        fs::create_dir_all(&folder).map_err(text)?;
        return fs::write(file, delay.to_string()).map_err(text);
    }
    match fs::remove_file(file) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(text(error)),
        _ => Ok(()),
    }
}

/// Stops a space that is about to be deleted, and deletes its scripts.
#[tauri::command(async)]
pub fn forget_space(app: AppHandle, id: String) -> Result<()> {
    let folder = folder_of(&app, &id)?;
    stop_space(id.clone())?;
    clear_log(id)?;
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

/// Starts a `routd` that goes on, and gives every line of JSON to `send`. Null is the end.
fn listen_to(arguments: &[&str], send: impl Fn(Value) + Send + 'static) -> Result<Child> {
    let mut child = routd()?
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(text)?;
    let output = child.stdout.take().ok_or("routd says nothing")?;
    thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(|line| line.ok()) {
            // The empty lines only check that somebody still listens.
            if let Ok(value) = serde_json::from_str::<Value>(&line) {
                send(value);
            }
        }
        send(Value::Null);
    });
    Ok(child)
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
    *current = Some(listen_to(&["watch"], move |status| {
        let _ = app.emit(STATUS, status);
    })?);
    Ok(())
}

/// Sends the log of a space to the page from its start, and then what is new. `run` tells one call from the next.
#[tauri::command(async)]
pub fn watch_log(
    app: AppHandle,
    watcher: State<LogWatcher>,
    id: String,
    run: String,
) -> Result<()> {
    if !is_id(&id) {
        return Err("This isn't a space".to_string());
    }
    let mut current = watcher.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((_, child)) = current.take() {
        end(child);
    }
    let name = run.clone();
    let child = listen_to(&["log", &id], move |batch| {
        let _ = app.emit(LOG, json!({ "run": name, "batch": batch }));
    })?;
    *current = Some((run, child));
    Ok(())
}

/// Leaves a later call alone.
#[tauri::command(async)]
pub fn unwatch_log(watcher: State<LogWatcher>, run: String) {
    let mut current = watcher.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((_, child)) = current.take_if(|(name, _)| *name == run) {
        end(child);
    }
}

#[tauri::command(async)]
pub fn clear_log(id: String) -> Result<()> {
    ask(&["clear".into(), id.into()]).map(drop)
}

/// What the variables of a running space have, as JSON.
#[tauri::command(async)]
pub fn space_values(id: String) -> Result<String> {
    let mut answer = ask(&["values".into(), id.into()])?;
    answer
        .values
        .remove("values")
        .ok_or("routd didn't say the values".to_string())
}

/// Everything about one line of a log: `details` and `picture` as JSON, and `data` as a JPEG in base64. Each can be missing.
#[tauri::command(async)]
pub fn log_details(id: String, line: u64) -> Result<HashMap<String, String>> {
    ask(&["more".into(), id.into(), line.to_string().into()]).map(|answer| answer.values)
}

/// The whole log of a space with its details and pictures, or nothing when it's empty.
pub fn whole_log(id: &str) -> Result<Option<Value>> {
    if !is_id(id) {
        return Err("This isn't a space".to_string());
    }
    let output = routd()?.args(["dump", id]).output().map_err(text)?;
    let log: Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| "routd stopped before it gave the log".to_string())?;
    // One that was running before an update says that it doesn't know the command.
    let lines = log["lines"]
        .as_array()
        .ok_or("routd is from another version of rout")?;
    Ok((!lines.is_empty()).then_some(log))
}

/// The spaces go on without the app.
pub fn stop_watching(app: &AppHandle) {
    let watcher = app.state::<Watcher>();
    let status = watcher
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    let watcher = app.state::<LogWatcher>();
    let log = watcher
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    status
        .into_iter()
        .chain(log.map(|(_, child)| child))
        .for_each(end);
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
