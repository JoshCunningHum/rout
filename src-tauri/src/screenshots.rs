//! The screenshots that image and text detection are set up on. They are files in the app data folder,
//! and the database describes them. See docs/design/storage.md.

use crate::capture::{
    HIDE_TIME, Restore, Result, Shot, Source, capture_screens, capture_window, text, wait_for_key,
};
use screen::check_permission;
use serde::Deserialize;
use std::{fs, io::ErrorKind, path::PathBuf, thread::sleep};
use tauri::{AppHandle, Manager, WebviewWindow, ipc::Response};
use xcap::{Monitor, image::RgbaImage};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    /// Of the new screenshot.
    id: String,
    source: Source,
    window_id: Option<u32>,
    /// The name of the screen.
    screen: Option<String>,
}

/// Answers with null when it was canceled.
#[tauri::command]
pub async fn take_screenshot(
    app: AppHandle,
    window: WebviewWindow,
    request: Request,
) -> Result<Option<Shot>> {
    check_permission()?;
    tauri::async_runtime::spawn_blocking(move || take(&app, &window, &request))
        .await
        .map_err(text)?
}

fn take(app: &AppHandle, window: &WebviewWindow, request: &Request) -> Result<Option<Shot>> {
    // Before anything is captured for it.
    file_of(app, &request.id)?;
    let (mut restore, events) = Restore::start(app, window)?;
    let (shot, picture) = if request.source == Source::Window {
        capture_window(request.window_id.ok_or("No window was chosen")?)?
    } else {
        restore.hide_windows()?;
        if request.source == Source::Key && !wait_for_key(app, &events)? {
            return Ok(None);
        }
        sleep(HIDE_TIME);
        let (shots, pictures) = capture_screens(app, &Monitor::all().map_err(text)?)?;
        let name = request.screen.as_deref().unwrap_or("main");
        shots
            .into_iter()
            .zip(pictures)
            .find(|(shot, _)| shot.name == name)
            .ok_or(format!("There is no screen {name}"))?
    };
    // Saving takes a while, and nothing has to stay hidden for it.
    drop(restore);
    save_picture(app, &request.id, &picture)?;
    Ok(Some(shot))
}

pub fn save_picture(app: &AppHandle, id: &str, picture: &RgbaImage) -> Result<()> {
    let file = file_of(app, id)?;
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder).map_err(text)?;
    }
    picture.save(file).map_err(text)
}

/// The picture as PNG.
#[tauri::command(async)]
pub fn screenshot_picture(app: AppHandle, id: String) -> Result<Response> {
    let bytes = fs::read(file_of(&app, &id)?).map_err(text)?;
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
pub fn delete_screenshots(app: AppHandle, ids: Vec<String>) -> Result<()> {
    for id in ids {
        match fs::remove_file(file_of(&app, &id)?) {
            Err(error) if error.kind() != ErrorKind::NotFound => return Err(text(error)),
            _ => {}
        }
    }
    Ok(())
}

pub fn file_of(app: &AppHandle, id: &str) -> Result<PathBuf> {
    if !is_id(id) {
        return Err("This isn't a screenshot".to_string());
    }
    let folder = app.path().app_data_dir().map_err(text)?;
    Ok(folder.join("screenshots").join(format!("{id}.png")))
}

/// Only an id that can't point at another folder.
pub fn is_id(id: &str) -> bool {
    id.len() == 36
        && id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_id_stays_in_the_folder() {
        assert!(is_id("0b8f9f0e-5a0c-4f0e-9d53-0a6f3a1c2b4d"));
        assert!(!is_id("../../../../../../../../etc/passwd..."));
        assert!(!is_id("../0b8f9f0e-5a0c-4f0e-9d53-0a6f3a1c2"));
        assert!(!is_id(""));
    }
}
