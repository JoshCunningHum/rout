//! The screens and what is on them. Everything is in real pixels. See docs/design/windows-and-screens.md.

#[cfg(windows)]
mod duplication;
#[cfg(windows)]
mod windows;

#[cfg(not(windows))]
use xcap::Window;
use xcap::{Monitor, image::RgbaImage};

pub type Result<T> = std::result::Result<T, String>;

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// On the whole desktop, or from some other corner. `right` and `bottom` are the first pixels outside.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right.saturating_sub(self.left)
    }

    pub fn height(&self) -> i32 {
        self.bottom.saturating_sub(self.top)
    }

    pub fn moved(&self, x: i32, y: i32) -> Self {
        Self {
            left: self.left.saturating_add(x),
            top: self.top.saturating_add(y),
            right: self.right.saturating_add(x),
            bottom: self.bottom.saturating_add(y),
        }
    }

    /// The part inside both, if any.
    pub fn shared(&self, other: &Self) -> Option<Self> {
        let shared = Self {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        };
        (shared.left < shared.right && shared.top < shared.bottom).then_some(shared)
    }
}

pub struct Screen {
    /// As formulas call it.
    pub name: String,
    pub area: Rect,
    /// Pixels in one of the system's own units, which are points on macOS and pixels on Windows.
    scale: f64,
    monitor: Monitor,
}

// SAFETY: On Windows, a monitor is only the system's number for a screen, which every thread can use. The system
// checks it each time, so one that is gone gives an error. xcap marks its windows the same way.
#[cfg(windows)]
unsafe impl Send for Screen {}
#[cfg(windows)]
unsafe impl Sync for Screen {}

/// Changes when screens are added, removed, moved or get another size. Nothing when the system has no quick way to know.
#[cfg(windows)]
pub fn layout() -> Option<[i32; 7]> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CMONITORS, SM_CXSCREEN, SM_CXVIRTUALSCREEN, SM_CYSCREEN,
        SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };
    // SAFETY: It takes a number and gives one.
    Some(
        [
            SM_CMONITORS,
            SM_CXSCREEN,
            SM_CYSCREEN,
            SM_XVIRTUALSCREEN,
            SM_YVIRTUALSCREEN,
            SM_CXVIRTUALSCREEN,
            SM_CYVIRTUALSCREEN,
        ]
        .map(|number| unsafe { GetSystemMetrics(number) }),
    )
}

/// The same.
#[cfg(not(windows))]
pub fn layout() -> Option<[i32; 7]> {
    None
}

/// Every screen. On macOS, names are only known on the main thread.
pub fn screens() -> Result<Vec<Screen>> {
    let monitors = Monitor::all().map_err(text)?;
    let names = unique_names(
        &monitors
            .iter()
            .map(|monitor| {
                let is_main = monitor.is_primary().unwrap_or(false);
                (is_main, monitor.friendly_name().unwrap_or_default())
            })
            .collect::<Vec<_>>(),
    );
    monitors
        .into_iter()
        .zip(names)
        .map(|(monitor, name)| {
            let scale = if cfg!(target_os = "macos") {
                f64::from(monitor.scale_factor().map_err(text)?)
            } else {
                1.0
            };
            let area = in_pixels(
                monitor.x().map_err(text)?,
                monitor.y().map_err(text)?,
                monitor.width().map_err(text)?,
                monitor.height().map_err(text)?,
                scale,
            );
            Ok(Screen {
                name,
                area,
                scale,
                monitor,
            })
        })
        .collect()
}

fn in_pixels(x: i32, y: i32, width: u32, height: u32, scale: f64) -> Rect {
    let pixels = |units: f64| (units * scale).round() as i32;
    let (left, top) = (pixels(f64::from(x)), pixels(f64::from(y)));
    Rect {
        left,
        top,
        right: left + pixels(f64::from(width)),
        bottom: top + pixels(f64::from(height)),
    }
}

/// From the system's own units to real pixels on the whole desktop.
pub fn point_in_pixels(screens: &[Screen], x: f64, y: f64) -> (f64, f64) {
    let scale = screens
        .iter()
        .find(|Screen { area, scale, .. }| {
            let (x, y) = (x * scale, y * scale);
            x >= f64::from(area.left)
                && x < f64::from(area.right)
                && y >= f64::from(area.top)
                && y < f64::from(area.bottom)
        })
        .map_or(1.0, |screen| screen.scale);
    (x * scale, y * scale)
}

/// The names formulas use. The main screen is always `main`.
pub fn unique_names(screens: &[(bool, String)]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for (index, (is_main, name)) in screens.iter().enumerate() {
        if *is_main {
            names.push("main".to_string());
            continue;
        }
        let name = name.trim();
        // xcap's name for a screen that has none changes each time.
        let base = if name.is_empty() || name.starts_with("Unknown Monitor") {
            format!("Screen {}", index + 1)
        } else {
            name.to_string()
        };
        let taken = |name: &str| {
            ["main", "window", "desktop"].contains(&name) || names.iter().any(|other| other == name)
        };
        let unique = std::iter::once(base.clone())
            .chain((2..).map(|number| format!("{base} {number}")))
            .find(|name| !taken(name))
            .unwrap_or(base);
        names.push(unique);
    }
    names
}

/// The window that has the focus.
#[cfg(windows)]
pub fn active_window(_: &[Screen]) -> Result<Rect> {
    windows::focused()
}

/// The window that has the focus.
#[cfg(not(windows))]
pub fn active_window(screens: &[Screen]) -> Result<Rect> {
    let missing = || "No window has the focus".to_string();
    let window = Window::all()
        .map_err(text)?
        .into_iter()
        .find(|window| window.is_focused().unwrap_or(false))
        .ok_or_else(missing)?;
    let monitor = window.current_monitor().map_err(text)?.id().map_err(text)?;
    let scale = screens
        .iter()
        .find(|screen| screen.monitor.id().is_ok_and(|id| id == monitor))
        .map_or(1.0, |screen| screen.scale);
    Ok(in_pixels(
        window.x().map_err(text)?,
        window.y().map_err(text)?,
        window.width().map_err(text)?,
        window.height().map_err(text)?,
        scale,
    ))
}

/// How a picture of the screen is taken.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Way {
    /// However the system does it. On Windows, GDI copies the part from the screen.
    #[default]
    Standard,
    /// From the picture that Windows keeps on the graphics card. Only on Windows.
    Duplication,
}

/// The same as `capture`, in one of several ways. When that one doesn't work, it also says why the standard one was used.
pub fn capture_by(way: Way, screens: &[Screen], area: Rect) -> Result<(RgbaImage, Option<String>)> {
    if way == Way::Standard {
        return capture(screens, area).map(|picture| (picture, None));
    }
    match parts_by(screens, area, duplicated) {
        Ok(picture) => Ok((picture, None)),
        Err(reason) => capture(screens, area).map(|picture| (picture, Some(reason))),
    }
}

#[cfg(windows)]
fn duplicated(screen: &Screen, part: Rect) -> Result<RgbaImage> {
    duplication::capture(screen.area, part)
}

#[cfg(not(windows))]
fn duplicated(_: &Screen, _: Rect) -> Result<RgbaImage> {
    Err("Only Windows has it".to_string())
}

/// What is on this part of the desktop now. Black where there is no screen.
pub fn capture(screens: &[Screen], area: Rect) -> Result<RgbaImage> {
    parts_by(screens, area, Screen::capture)
}

/// `take` gives the picture of a part that is entirely on one screen.
fn parts_by(
    screens: &[Screen],
    area: Rect,
    take: impl Fn(&Screen, Rect) -> Result<RgbaImage>,
) -> Result<RgbaImage> {
    let parts: Vec<_> = screens
        .iter()
        .filter_map(|screen| Some((screen, screen.area.shared(&area)?)))
        .collect();
    if let [(screen, part)] = parts[..]
        && part == area
    {
        return take(screen, part);
    }
    if parts.is_empty() {
        return Err("The region isn't on any screen".to_string());
    }
    let mut picture = RgbaImage::new(area.width() as u32, area.height() as u32);
    for (screen, part) in parts {
        xcap::image::imageops::replace(
            &mut picture,
            &take(screen, part)?,
            i64::from(part.left) - i64::from(area.left),
            i64::from(part.top) - i64::from(area.top),
        );
    }
    Ok(picture)
}

impl Screen {
    /// `part` is on the desktop, and entirely on this screen.
    fn capture(&self, part: Rect) -> Result<RgbaImage> {
        let part = part.moved(-self.area.left, -self.area.top);
        // The system can only capture whole units, so this can be a little more than was asked for.
        let first = |pixels: i32| (f64::from(pixels) / self.scale).floor() as u32;
        let last = |pixels: i32, end: i32| {
            (f64::from(pixels) / self.scale)
                .ceil()
                .min((f64::from(end) / self.scale).round()) as u32
        };
        let (x, y) = (first(part.left), first(part.top));
        let width = last(part.right, self.area.width()) - x;
        let height = last(part.bottom, self.area.height()) - y;
        let picture = self
            .monitor
            .capture_region(x, y, width, height)
            .map_err(text)?;
        let inside = |pixels: i32, start: u32| {
            (pixels - (f64::from(start) * self.scale).round() as i32) as u32
        };
        let (left, top) = (inside(part.left, x), inside(part.top, y));
        let size = (part.width() as u32, part.height() as u32);
        if (left, top) == (0, 0) && picture.dimensions() == size {
            return Ok(picture);
        }
        if left + size.0 > picture.width() || top + size.1 > picture.height() {
            return Err("The screen gave a picture of another size".to_string());
        }
        Ok(xcap::image::imageops::crop_imm(&picture, left, top, size.0, size.1).to_image())
    }
}

/// Without it, macOS gives a picture of the background without any windows.
#[cfg(target_os = "macos")]
pub fn check_permission() -> Result<()> {
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }
    // SAFETY: Both take nothing and only ask the system.
    if unsafe { CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() } {
        return Ok(());
    }
    Err(
        "Allow it in System Settings > Privacy & Security > Screen Recording, then restart rout"
            .to_string(),
    )
}

#[cfg(not(target_os = "macos"))]
pub fn check_permission() -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(screens: &[(bool, &str)]) -> Vec<String> {
        let screens: Vec<_> = screens
            .iter()
            .map(|(main, name)| (*main, name.to_string()))
            .collect();
        unique_names(&screens)
    }

    #[test]
    fn names_every_screen_once() {
        assert_eq!(
            names(&[(false, "DELL"), (true, "DELL"), (false, "DELL")]),
            ["DELL", "main", "DELL 2"]
        );
        assert_eq!(
            names(&[(false, "main"), (false, "Unknown Monitor 81")]),
            ["main 2", "Screen 2"]
        );
    }

    #[test]
    fn shares_only_what_is_in_both() {
        let screen = Rect {
            left: -100,
            top: 0,
            right: 0,
            bottom: 50,
        };
        let area = Rect {
            left: -10,
            top: 40,
            right: 20,
            bottom: 90,
        };
        assert_eq!(
            screen.shared(&area),
            Some(Rect {
                left: -10,
                top: 40,
                right: 0,
                bottom: 50
            })
        );
        assert_eq!(screen.shared(&area.moved(10, 0)), None);
    }
}
