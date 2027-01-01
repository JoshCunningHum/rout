//! Trying out detection from its setup dialog, with the same `routd` commands a finished
//! script uses. See docs/design/tools.md.

use crate::{
    capture::{HIDE_TIME, Restore, Result, text},
    screenshots::file_of,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    process::Command,
    thread::sleep,
};
use tauri::{AppHandle, WebviewWindow};
use xcap::image::{self, RgbaImage};

/// `right` and `bottom` are the first pixels outside.
#[derive(Clone, Copy, Deserialize)]
pub struct PickBox {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Deserialize)]
pub struct Region {
    #[serde(rename = "box")]
    area: PickBox,
    /// Empty for the active window, `desktop`, or the name of a screen.
    from: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestImage {
    screenshot_id: String,
    target: PickBox,
    tolerance: f64,
}

#[derive(Deserialize)]
pub struct TestPixel {
    color: String,
    tolerance: f64,
}

#[derive(Deserialize)]
pub struct Test {
    #[serde(flatten)]
    goal: Goal,
    region: Option<Region>,
    /// How to take the picture, as `routd` calls it. The standard way when missing.
    capture: Option<String>,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Goal {
    Image {
        images: Vec<TestImage>,
    },
    Text {
        patterns: Vec<String>,
        match_case: bool,
    },
    Pixel {
        pixels: Vec<TestPixel>,
    },
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Answer {
    found: bool,
    /// As in docs/design/tools.md, Results.
    pub values: HashMap<String, String>,
}

/// Looks once, at the screen without rout's windows.
#[tauri::command]
pub async fn test_detection(app: AppHandle, window: WebviewWindow, test: Test) -> Result<Answer> {
    tauri::async_runtime::spawn_blocking(move || {
        // The files stay until this is done.
        let mut targets = Vec::new();
        let mut arguments: Vec<OsString>;
        match test.goal {
            Goal::Image { images } => {
                arguments = vec!["find-image".into()];
                for (index, image) in images.into_iter().enumerate() {
                    let screenshot = file_of(&app, &image.screenshot_id)?;
                    let file = Cut::new(&screenshot, image.target, index)?;
                    arguments.extend(["--image".into(), (&file.0).into()]);
                    arguments.extend(["--tolerance".into(), image.tolerance.to_string().into()]);
                    targets.push(file);
                }
            }
            Goal::Text {
                patterns,
                match_case,
            } => {
                arguments = vec!["read-text".into()];
                for pattern in patterns {
                    arguments.extend(["--text".into(), pattern.into()]);
                }
                if match_case {
                    arguments.push("--match-case".into());
                }
            }
            Goal::Pixel { pixels } => {
                arguments = vec!["find-pixel".into()];
                for pixel in pixels {
                    arguments.extend(["--color".into(), pixel.color.into()]);
                    arguments.extend(["--tolerance".into(), pixel.tolerance.to_string().into()]);
                }
            }
        }
        arguments.push("--closest".into());
        if let Some(way) = test.capture {
            arguments.extend(["--capture".into(), way.into()]);
        }
        if let Some(Region { area, from }) = test.region {
            let place = match from.as_str() {
                "" => "window".to_string(),
                "desktop" => from,
                _ => format!("screen:{from}"),
            };
            arguments.extend(["--region".into(), region_text(&place, area).into()]);
        }

        let (mut restore, _events) = Restore::start(&app, &window)?;
        restore.hide_windows()?;
        sleep(HIDE_TIME);
        ask(&arguments)
    })
    .await
    .map_err(text)?
}

/// The text in a part of a screenshot. Empty when there is none.
#[tauri::command]
pub async fn read_target(app: AppHandle, id: String, target: PickBox) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let answer = ask(&[
            "read-text".into(),
            "--in".into(),
            file_of(&app, &id)?.into(),
            "--region".into(),
            region_text("picture", target).into(),
        ])?;
        Ok(answer.values.get("text").cloned().unwrap_or_default())
    })
    .await
    .map_err(text)?
}

fn region_text(place: &str, area: PickBox) -> String {
    let PickBox {
        left,
        top,
        right,
        bottom,
    } = area;
    format!("{place}:{left},{top},{right},{bottom}")
}

/// A part of a screenshot in a file of its own, for as long as the test takes.
struct Cut(PathBuf);

impl Cut {
    /// Several can come from the same screenshot, so each has a number.
    fn new(screenshot: &Path, area: PickBox, number: usize) -> Result<Self> {
        let part = cut(screenshot, area)?;
        // Next to the screenshot, since other users can often read the folder for temporary files.
        let cut = Self(screenshot.with_extension(format!("target-{number}.png")));
        part.save(&cut.0).map_err(text)?;
        Ok(cut)
    }
}

pub fn cut(screenshot: &Path, area: PickBox) -> Result<RgbaImage> {
    let picture = image::open(screenshot).map_err(text)?;
    // A negative number becomes one that is certainly outside.
    let size = |number: i32| u32::try_from(number).unwrap_or(u32::MAX);
    let (width, height) = (
        size(area.right.saturating_sub(area.left)),
        size(area.bottom.saturating_sub(area.top)),
    );
    let part = picture.crop_imm(size(area.left), size(area.top), width, height);
    if width == 0 || height == 0 || (part.width(), part.height()) != (width, height) {
        return Err("What to find isn't in the screenshot".to_string());
    }
    Ok(part.into_rgba8())
}

impl Drop for Cut {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// `routd`, without a window.
pub fn routd() -> Result<Command> {
    // Tauri puts it there. See scripts/build-routd.ts.
    let program = std::env::current_exe()
        .map_err(text)?
        .with_file_name(format!("routd{}", std::env::consts::EXE_SUFFIX));
    if !program.exists() {
        return Err("routd is missing. Build it with `just routd`".to_string());
    }
    #[cfg_attr(not(windows), expect(unused_mut))]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::os::windows::process::CommandExt::creation_flags(&mut command, CREATE_NO_WINDOW);
    }
    Ok(command)
}

pub fn ask(arguments: &[OsString]) -> Result<Answer> {
    let output = routd()?.args(arguments).output().map_err(text)?;
    read_answer(
        output.status.code(),
        &String::from_utf8_lossy(&output.stdout),
    )
}

fn read_answer(code: Option<i32>, output: &str) -> Result<Answer> {
    let mut values: HashMap<_, _> = output
        .lines()
        .filter_map(|line| line.split_once('='))
        .map(|(name, value)| (name.to_string(), unescape(value)))
        .collect();
    match code {
        Some(code @ (0 | 1)) => Ok(Answer {
            found: code == 0,
            values,
        }),
        _ => Err(values
            .remove("error")
            .unwrap_or_else(|| "routd stopped before it answered".to_string())),
    }
}

/// `\n` is a line break and `\\` a backslash.
fn unescape(value: &str) -> String {
    let mut characters = value.chars();
    let mut text = String::new();
    while let Some(character) = characters.next() {
        text.push(match character {
            '\\' => match characters.next() {
                Some('n') => '\n',
                Some(other) => other,
                None => character,
            },
            _ => character,
        });
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_routd_prints() {
        let answer = read_answer(Some(1), "found=0\ntext=a=1\\nC:\\\\new\n").unwrap();
        assert!(!answer.found);
        assert_eq!(answer.values["text"], "a=1\nC:\\new");
        assert_eq!(
            read_answer(Some(2), "error=The region is empty\n"),
            Err("The region is empty".to_string())
        );
        assert!(read_answer(None, "").is_err());
    }

    #[test]
    fn reads_what_to_test() {
        let test: Test = serde_json::from_str(
            r##"{"kind":"pixel","pixels":[{"color":"#ff8800","tolerance":5}],"region":{"box":{"left":1,"top":2,"right":3,"bottom":4},"from":"main"},"capture":"duplication"}"##,
        )
        .unwrap();
        assert!(matches!(&test.goal, Goal::Pixel { pixels } if pixels[0].tolerance == 5.0));
        assert_eq!(test.region.unwrap().from, "main");
        let test = r#"{"kind":"text","patterns":["a"],"matchCase":true,"region":null}"#;
        let test: Test = serde_json::from_str(test).unwrap();
        assert!(matches!(
            test.goal,
            Goal::Text {
                match_case: true,
                ..
            }
        ));
        assert_eq!(test.capture, None);
    }

    #[test]
    fn cuts_a_part_and_cleans_it_up() {
        let folder = std::env::temp_dir().join(format!("rout-cut-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("whole.png");
        let whole =
            image::RgbaImage::from_fn(20, 10, |x, y| image::Rgba([x as u8, y as u8, 0, 255]));
        whole.save(&file).unwrap();
        let area = |left, top, right, bottom| PickBox {
            left,
            top,
            right,
            bottom,
        };

        let cut = Cut::new(&file, area(5, 2, 8, 6), 0).unwrap();
        let part = image::open(&cut.0).unwrap().into_rgba8();
        assert_eq!(part.dimensions(), (3, 4));
        assert_eq!(part.get_pixel(0, 0).0, [5, 2, 0, 255]);
        let place = cut.0.clone();
        drop(cut);
        assert!(!place.exists());

        for wrong in [area(5, 2, 5, 6), area(15, 2, 25, 6), area(-2, 2, 5, 6)] {
            assert!(Cut::new(&file, wrong, 0).is_err());
        }
        fs::remove_dir_all(&folder).unwrap();
    }
}
