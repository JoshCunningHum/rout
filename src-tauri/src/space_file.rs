//! Spaces as files. The page writes and reads what is in them, see app/lib/spaces/space-file.ts. Here is what
//! it can't do: the dialogs, the files, and the pictures. It never gets to say which file is used.

use crate::{
    capture::{Result, text},
    detection::{PickBox, cut},
    running::whole_log,
    screenshots::file_of,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::{Map, Value};
use std::{
    fs,
    io::{Cursor, Read},
    path::Path,
};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};
use xcap::image::{ImageFormat, ImageReader, Limits, RgbaImage};

const EXTENSION: &str = "rout";
const MAX_FILE: u64 = 100 * 1024 * 1024;
/// More than any screen has on one side.
const MAX_SIDE: u32 = 16_384;

#[derive(Serialize)]
pub struct Opened {
    /// Only its name, to talk about it.
    name: String,
    content: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    has_log: bool,
    /// Why the log isn't in it.
    problem: Option<String>,
}

/// A part of a screenshot, as PNG in base64.
#[tauri::command(async)]
pub fn cut_screenshot(app: AppHandle, id: String, target: PickBox) -> Result<String> {
    encode(&cut(&file_of(&app, &id)?, target)?)
}

/// Saves a picture from a file as a new screenshot.
#[tauri::command(async)]
pub fn add_screenshot(app: AppHandle, id: String, png: String, size: (u32, u32)) -> Result<()> {
    let file = file_of(&app, &id)?;
    if file.exists() {
        return Err("There is a screenshot with this id already".to_string());
    }
    let picture = decode(&png)?;
    if picture.dimensions() != size {
        return Err("A picture has another size than the file says".to_string());
    }
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder).map_err(text)?;
    }
    picture.save(file).map_err(text)
}

/// Answers with nothing when it was canceled. `log_of` is the space whose log goes into the file. That can be large, so it
/// doesn't go through the page. Without it, the space is still saved.
#[tauri::command]
pub async fn save_space_file(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    content: String,
    log_of: Option<String>,
) -> Result<Option<Saved>> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = format!("{}.{EXTENSION}", file_name(&name));
        let Some(file) = dialog(&app, &window)
            .set_file_name(name)
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let whole = match log_of {
            Some(id) => {
                whole_log(&id).and_then(|log| log.map(|log| with_log(&content, log)).transpose())
            }
            None => Ok(None),
        };
        let (whole, problem) = match whole {
            Ok(whole) => (whole, None),
            Err(problem) => (None, Some(problem)),
        };
        write(
            &file.into_path().map_err(text)?,
            whole.as_ref().unwrap_or(&content),
        )?;
        Ok(Some(Saved {
            has_log: whole.is_some(),
            problem,
        }))
    })
    .await
    .map_err(text)?
}

/// Empty when it was canceled. A file that can't be read doesn't stop the others.
#[tauri::command]
pub async fn open_space_files(app: AppHandle, window: WebviewWindow) -> Result<Vec<Opened>> {
    tauri::async_runtime::spawn_blocking(move || {
        let files = dialog(&app, &window)
            .blocking_pick_files()
            .unwrap_or_default();
        files
            .into_iter()
            .map(|file| {
                let path = file.into_path().map_err(text)?;
                let (content, error) = match read(&path) {
                    Ok(content) => (Some(content), None),
                    Err(error) => (None, Some(error)),
                };
                let name = path.file_name().unwrap_or_default();
                Ok(Opened {
                    name: name.to_string_lossy().into_owned(),
                    content,
                    error,
                })
            })
            .collect()
    })
    .await
    .map_err(text)?
}

fn dialog(app: &AppHandle, window: &WebviewWindow) -> FileDialogBuilder<tauri::Wry> {
    app.dialog()
        .file()
        .set_parent(window)
        .add_filter("rout space", &[EXTENSION])
}

fn with_log(content: &str, log: Value) -> Result<String> {
    let mut file: Map<String, Value> = serde_json::from_str(content).map_err(text)?;
    file.insert("log".to_string(), log);
    let whole = serde_json::to_string(&file).map_err(text)?;
    if whole.len() as u64 > MAX_FILE {
        return Err("The file would be larger than 100 MB".to_string());
    }
    Ok(whole)
}

/// Through a second file, so a full disk never leaves half of one in place of an older one.
fn write(path: &Path, content: &str) -> Result<()> {
    let part = path.with_extension(format!("{EXTENSION}.part"));
    let result = fs::write(&part, content).and_then(|()| fs::rename(&part, path));
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result.map_err(text)
}

fn read(path: &Path) -> Result<String> {
    let mut content = String::new();
    // Not by its size on disk, which can still change.
    fs::File::open(path)
        .map_err(text)?
        .take(MAX_FILE + 1)
        .read_to_string(&mut content)
        .map_err(|_| "This isn't a rout space".to_string())?;
    if content.len() as u64 > MAX_FILE {
        return Err("The file is larger than 100 MB".to_string());
    }
    Ok(content)
}

/// Without what Windows doesn't allow in a name.
fn file_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|character| match character {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            _ if character.is_control() => '-',
            _ => character,
        })
        .take(100)
        .collect();
    let name = name.trim().trim_matches('.');
    if name.is_empty() { "Space" } else { name }.to_string()
}

fn encode(picture: &RgbaImage) -> Result<String> {
    let mut png = Cursor::new(Vec::new());
    picture.write_to(&mut png, ImageFormat::Png).map_err(text)?;
    Ok(STANDARD.encode(png.into_inner()))
}

/// Only what can be seen is kept: the picture is written again, without anything else that was in the file.
fn decode(png: &str) -> Result<RgbaImage> {
    let broken = "A picture in the file is broken";
    let bytes = STANDARD.decode(png).map_err(|_| broken)?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    reader.limits(limits);
    Ok(reader.decode().map_err(|_| broken)?.into_rgba8())
}

#[cfg(test)]
mod tests {
    use super::*;
    use xcap::image::Rgba;

    #[test]
    fn a_picture_stays_the_same() {
        let picture = RgbaImage::from_fn(5, 3, |x, y| Rgba([x as u8, y as u8, 7, 255]));
        assert_eq!(decode(&encode(&picture).unwrap()).unwrap(), picture);
    }

    #[test]
    fn only_pictures_of_a_usual_size_are_read() {
        assert!(decode("not base64!").is_err());
        assert!(decode(&STANDARD.encode("<svg/>")).is_err());
        assert!(decode(&encode(&RgbaImage::new(MAX_SIDE + 1, 1)).unwrap()).is_err());
    }

    #[test]
    fn a_name_works_on_windows() {
        assert_eq!(file_name("Farm: gold/iron?"), "Farm- gold-iron-");
        assert_eq!(file_name(r"..\..\x"), "-..-x");
        assert_eq!(file_name(" .. "), "Space");
    }

    #[test]
    fn a_log_goes_next_to_the_space() {
        let whole = with_log(
            r#"{"space":{"name":"é"}}"#,
            serde_json::json!({ "lines": [1] }),
        );
        let file: Value = serde_json::from_str(&whole.unwrap()).unwrap();
        assert_eq!(file["space"]["name"], "é");
        assert_eq!(file["log"]["lines"][0], 1);
        let large = Value::String("x".repeat(MAX_FILE as usize));
        assert!(with_log("{}", large).is_err());
    }

    #[test]
    fn a_file_is_replaced_as_a_whole() {
        let folder = std::env::temp_dir().join(format!("rout-space-file-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("Farm.rout");
        write(&path, "old").unwrap();
        write(&path, "new").unwrap();
        assert_eq!(read(&path).unwrap(), "new");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
        fs::write(&path, [0xff, 0xfe]).unwrap();
        assert!(read(&path).is_err());
        fs::remove_file(&path).unwrap();
        fs::remove_dir(&folder).unwrap();
    }
}
