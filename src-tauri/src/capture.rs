//! Picking a point, an area or a color on a frozen picture of the screens.
//!
//! rout's windows hide, the screens are captured, and a window over each of them shows its picture
//! (`app/pages/pick.vue`). Pictures only stay in memory, and only for as long as the pick takes, since a
//! screenshot can show private things. Only the picture of a single window can be kept, as a screenshot.

use crate::{recording::STOP_KEY, screenshots::save_picture};
use screen::{check_permission, unique_names};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    sync::{
        Mutex,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread::sleep,
    time::Duration,
};
use tauri::{
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    ipc::Response,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use xcap::{
    Monitor, Window,
    image::{Rgba, RgbaImage, imageops::replace},
};

/// Also in `capabilities/picker.json`.
pub const LABEL: &str = "picker-";
const WAIT_LABEL: &str = "picker-wait";
/// Also shown in `PickerWait.vue`.
const CAPTURE_KEY: &str = "Ctrl+Alt+F11";
/// For a hidden window to be gone from the screen.
pub const HIDE_TIME: Duration = Duration::from_millis(250);
/// For the picker windows to load.
const LOAD_TIME: Duration = Duration::from_secs(15);

pub type Result<T> = std::result::Result<T, String>;

pub fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Screens,
    /// The screens, once the capture key is pressed.
    Key,
    Window,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    source: Source,
    window_id: Option<u32>,
    /// The id of a new screenshot, to keep the picture of the window that was picked on.
    keep: Option<String>,
    /// What to pick, which only the picker reads.
    goal: Value,
}

/// In real pixels, from the corner of its picture.
#[derive(Clone, Debug, PartialEq, Serialize)]
struct Area {
    left: i32,
    top: i32,
    width: i32,
    height: i32,
}

/// One picture. In real pixels, with its place on the whole desktop.
#[derive(Clone, Serialize)]
pub struct Shot {
    pub name: String,
    left: i32,
    top: i32,
    pub width: u32,
    pub height: u32,
    /// The windows on it, from front to back.
    windows: Vec<Area>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Setup {
    goal: Value,
    shots: Vec<Shot>,
    /// The size of a second picture, of the screen behind a single window. Missing when the screens
    /// themselves were captured.
    backdrop: Option<(u32, u32)>,
}

pub enum Event {
    Key,
    Ready,
    Done(Value),
    Canceled,
}

struct Session {
    events: Sender<Event>,
    setup: Option<Setup>,
    pictures: Vec<RgbaImage>,
}

/// The pick that is going on, if any.
#[derive(Default)]
pub struct Picker(Mutex<Option<Session>>);

impl Picker {
    pub fn send(&self, event: Event) {
        if let Some(session) = self.0.lock().unwrap().as_ref() {
            let _ = session.events.send(event);
        }
    }
}

#[derive(Serialize)]
pub struct OpenWindow {
    id: u32,
    app: String,
    title: String,
}

/// The windows that can be captured, from front to back.
#[tauri::command(async)]
pub fn list_windows() -> Result<Vec<OpenWindow>> {
    check_permission()?;
    Ok(open_windows()?
        .iter()
        .filter_map(|window| {
            Some(OpenWindow {
                id: window.id().ok()?,
                app: window.app_name().ok()?,
                title: window.title().ok()?,
            })
        })
        .collect())
}

/// What was picked, or null when it was canceled.
#[derive(Default, Serialize)]
pub struct Answer {
    picked: Value,
    /// Of the picture that was kept.
    shot: Option<Shot>,
    /// Why it couldn't be kept. What was picked still counts.
    problem: Option<String>,
}

#[tauri::command]
pub async fn pick(app: AppHandle, window: WebviewWindow, request: Request) -> Result<Answer> {
    check_permission()?;
    tauri::async_runtime::spawn_blocking(move || run(&app, &window, request))
        .await
        .map_err(text)?
}

fn only_picker(window: &WebviewWindow) -> Result<()> {
    if window.label().starts_with(LABEL) {
        Ok(())
    } else {
        Err("Only the picker can do this".to_string())
    }
}

#[tauri::command]
pub fn picker_setup(window: WebviewWindow, picker: State<Picker>) -> Result<Setup> {
    only_picker(&window)?;
    let session = picker.0.lock().unwrap();
    session
        .as_ref()
        .and_then(|session| session.setup.clone())
        .ok_or_else(|| "Nothing is being picked".to_string())
}

/// The pixels of a picture, four bytes each: red, green, blue and alpha.
#[tauri::command(async)]
pub fn picker_picture(
    window: WebviewWindow,
    picker: State<Picker>,
    index: usize,
) -> Result<Response> {
    only_picker(&window)?;
    let session = picker.0.lock().unwrap();
    let picture = session
        .as_ref()
        .and_then(|session| session.pictures.get(index))
        .ok_or("There is no such picture")?;
    Ok(Response::new(picture.as_raw().clone()))
}

/// The page has drawn its picture, so its window can show.
#[tauri::command]
pub fn picker_ready(window: WebviewWindow, picker: State<Picker>) -> Result<()> {
    only_picker(&window)?;
    window.show().map_err(text)?;
    picker.send(Event::Ready);
    Ok(())
}

/// Null cancels.
#[tauri::command]
pub fn finish_pick(window: WebviewWindow, picker: State<Picker>, result: Value) -> Result<()> {
    only_picker(&window)?;
    picker.send(if result.is_null() {
        Event::Canceled
    } else {
        Event::Done(result)
    });
    Ok(())
}

/// The names of the screens, as a region uses them.
#[tauri::command]
pub async fn list_screens(app: AppHandle) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || screen_names(&app, &Monitor::all().map_err(text)?))
        .await
        .map_err(text)?
}

/// Ends the pick and brings rout's windows back, however it ended.
pub struct Restore {
    app: AppHandle,
    hidden: Vec<WebviewWindow>,
    asked_from: WebviewWindow,
}

impl Restore {
    /// Fails while something else is being picked.
    pub fn start(app: &AppHandle, window: &WebviewWindow) -> Result<(Self, Receiver<Event>)> {
        let events = start_session(app)?;
        let restore = Self {
            app: app.clone(),
            hidden: Vec::new(),
            asked_from: window.clone(),
        };
        Ok((restore, events))
    }

    pub fn hide_windows(&mut self) -> Result<()> {
        for (label, window) in self.app.webview_windows() {
            if !label.starts_with(LABEL) && window.is_visible().unwrap_or(false) {
                window.hide().map_err(text)?;
                self.hidden.push(window);
            }
        }
        Ok(())
    }
}

impl Drop for Restore {
    fn drop(&mut self) {
        *self.app.state::<Picker>().0.lock().unwrap() = None;
        for key in [CAPTURE_KEY, "Escape", STOP_KEY] {
            // Fails when it wasn't registered, which is fine.
            let _ = self.app.global_shortcut().unregister(key);
        }
        for (label, window) in self.app.webview_windows() {
            if label.starts_with(LABEL) {
                let _ = window.destroy();
            }
        }
        for window in &self.hidden {
            let _ = window.show();
        }
        let _ = self.asked_from.set_focus();
    }
}

fn run(app: &AppHandle, window: &WebviewWindow, request: Request) -> Result<Answer> {
    let (mut restore, events) = Restore::start(app, window)?;

    let monitors = Monitor::all().map_err(text)?;
    let (setup, pictures, places) = if request.source == Source::Window {
        let id = request.window_id.ok_or("No window was chosen")?;
        let monitor = monitor_of(window, &monitors)?;
        let (shot, picture) = capture_window(id)?;
        let mut backdrop = monitor.capture_image().map_err(text)?;
        make_opaque(&mut backdrop);
        let setup = Setup {
            goal: request.goal,
            shots: vec![shot],
            backdrop: Some(backdrop.dimensions()),
        };
        (setup, vec![picture, backdrop], vec![monitor])
    } else {
        restore.hide_windows()?;
        if request.source == Source::Key && !wait_for_key(app, &events)? {
            return Ok(Answer::default());
        }
        sleep(HIDE_TIME);
        let (shots, pictures) = capture_screens(app, &monitors)?;
        let setup = Setup {
            goal: request.goal,
            shots,
            backdrop: None,
        };
        (setup, pictures, monitors)
    };

    if let Some(session) = app.state::<Picker>().0.lock().unwrap().as_mut() {
        session.setup = Some(setup);
        session.pictures = pictures;
    }

    // The page also listens for Esc, but only while its window has the focus.
    let _ = app.global_shortcut().on_shortcut("Escape", |app, _, _| {
        app.state::<Picker>().send(Event::Canceled)
    });
    let windows = places
        .iter()
        .enumerate()
        .map(|(index, monitor)| Ok((open_picker(app, index, monitor)?, bounds_of(monitor)?)))
        .collect::<Result<Vec<_>>>()?;
    let picked = wait_for_pick(app, &events, &windows)?;
    let kept = request
        .keep
        .filter(|_| !picked.is_null())
        .and_then(|id| Some((id, take_window(app, request.source, &picked)?)));
    // Saving takes a while, and nothing has to stay open for it.
    drop(restore);
    let mut answer = Answer {
        picked,
        ..Answer::default()
    };
    if let Some((id, (shot, picture))) = kept {
        match save_picture(app, &id, &picture) {
            Ok(()) => answer.shot = Some(shot),
            Err(problem) => answer.problem = Some(problem),
        }
    }
    Ok(answer)
}

/// The picture of the window that was picked on. Nothing when it's measured from something else, since a whole screen can
/// show anything.
fn take_window(app: &AppHandle, source: Source, picked: &Value) -> Option<(Shot, RgbaImage)> {
    let picker = app.state::<Picker>();
    let mut session = picker.0.lock().unwrap();
    let session = session.as_mut()?;
    let shots = &session.setup.as_ref()?.shots;
    if source == Source::Window {
        let shot = shots.first()?.clone();
        // The pick doesn't need it anymore.
        return Some((shot, session.pictures.drain(..).next()?));
    }
    let index = |name: &str| usize::try_from(picked["on"][name].as_u64()?).ok();
    let screen = index("screen")?;
    let area = shots.get(screen)?.windows.get(index("window")?)?;
    let picture = cut_window(session.pictures.get(screen)?, area)?;
    Some((window_shot(picture.dimensions()), picture))
}

/// In the full size of the window, so places on it stay right. What is off the screen is black.
fn cut_window(screen: &RgbaImage, area: &Area) -> Option<RgbaImage> {
    let size = |units: i32| u32::try_from(units).ok().filter(|size| *size > 0);
    let mut picture =
        RgbaImage::from_pixel(size(area.width)?, size(area.height)?, Rgba([0, 0, 0, 255]));
    replace(
        &mut picture,
        screen,
        -i64::from(area.left),
        -i64::from(area.top),
    );
    Some(picture)
}

fn start_session(app: &AppHandle) -> Result<Receiver<Event>> {
    let picker = app.state::<Picker>();
    let mut session = picker.0.lock().unwrap();
    if session.is_some() {
        return Err("Something is already being picked or recorded".to_string());
    }
    let (events, receiver) = channel();
    *session = Some(Session {
        events,
        setup: None,
        pictures: Vec::new(),
    });
    Ok(receiver)
}

/// Shows a small window until the key is pressed. False when it was canceled.
pub fn wait_for_key(app: &AppHandle, events: &Receiver<Event>) -> Result<bool> {
    app.global_shortcut()
        .on_shortcut(CAPTURE_KEY, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                app.state::<Picker>().send(Event::Key);
            }
        })
        .map_err(|error| format!("{CAPTURE_KEY} can't be used: {error}"))?;

    let window = WebviewWindowBuilder::new(app, WAIT_LABEL, WebviewUrl::App("pick?wait=1".into()))
        .title("rout")
        .inner_size(360.0, 56.0)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focused(false)
        .build()
        .map_err(text)?;
    cancel_when_closed(&window);

    loop {
        match events.recv().map_err(text)? {
            Event::Key => break,
            Event::Canceled => return Ok(false),
            Event::Ready | Event::Done(_) => {}
        }
    }
    // Hidden rather than closed, since closing counts as canceling.
    window.hide().map_err(text)?;
    Ok(true)
}

pub fn cancel_when_closed(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            app.state::<Picker>().send(Event::Canceled);
        }
    });
}

/// Where a screen is, in the system's own units: points on macOS, pixels on Windows.
#[derive(Clone, Copy)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl Bounds {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= f64::from(self.x)
            && y >= f64::from(self.y)
            && x < f64::from(self.x) + f64::from(self.width)
            && y < f64::from(self.y) + f64::from(self.height)
    }
}

fn bounds_of(monitor: &Monitor) -> Result<Bounds> {
    Ok(Bounds {
        x: monitor.x().map_err(text)?,
        y: monitor.y().map_err(text)?,
        width: monitor.width().map_err(text)?,
        height: monitor.height().map_err(text)?,
    })
}

/// A window that covers the whole screen. Hidden until its page is ready.
fn open_picker(app: &AppHandle, index: usize, monitor: &Monitor) -> Result<WebviewWindow> {
    let bounds = bounds_of(monitor)?;
    let window = WebviewWindowBuilder::new(
        app,
        format!("{LABEL}{index}"),
        WebviewUrl::App(format!("pick?screen={index}").into()),
    )
    .title("rout")
    .decorations(false)
    .shadow(false)
    .resizable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .accept_first_mouse(true)
    .visible(false)
    .build()
    .map_err(text)?;
    cover(&window, bounds)?;
    cancel_when_closed(&window);
    Ok(window)
}

#[cfg(target_os = "macos")]
fn cover(window: &WebviewWindow, bounds: Bounds) -> Result<()> {
    use objc2_app_kit::{NSScreenSaverWindowLevel, NSWindow, NSWindowCollectionBehavior};
    use tauri::{LogicalPosition, LogicalSize};

    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let Ok(pointer) = target.ns_window() else {
                return;
            };
            // SAFETY: Tauri gives the window's own NSWindow, which outlives this call, and this runs on
            // the main thread.
            let ns_window = unsafe { &*pointer.cast::<NSWindow>() };
            // Over the menu bar and the Dock, and over an app that is in full screen.
            ns_window.setLevel(NSScreenSaverWindowLevel);
            ns_window.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::FullScreenAuxiliary,
            );
        })
        .map_err(text)?;
    window
        .set_size(LogicalSize::new(bounds.width, bounds.height))
        .map_err(text)?;
    window
        .set_position(LogicalPosition::new(bounds.x, bounds.y))
        .map_err(text)
}

#[cfg(not(target_os = "macos"))]
fn cover(window: &WebviewWindow, bounds: Bounds) -> Result<()> {
    use tauri::{PhysicalPosition, PhysicalSize};

    // Moving to a screen with other scaling can resize the window, so the size comes last.
    window
        .set_position(PhysicalPosition::new(bounds.x, bounds.y))
        .map_err(text)?;
    window
        .set_size(PhysicalSize::new(bounds.width, bounds.height))
        .map_err(text)
}

/// Keeps the focus on the screen with the mouse, which only sends its movements and keys there.
fn wait_for_pick(
    app: &AppHandle,
    events: &Receiver<Event>,
    windows: &[(WebviewWindow, Bounds)],
) -> Result<Value> {
    let mut ready = 0;
    let mut waited = Duration::ZERO;
    let mut focused = None;
    let step = Duration::from_millis(80);
    loop {
        match events.recv_timeout(step) {
            Ok(Event::Done(result)) => return Ok(result),
            Ok(Event::Canceled) | Err(RecvTimeoutError::Disconnected) => return Ok(Value::Null),
            Ok(Event::Ready) => ready += 1,
            Ok(Event::Key) => {}
            Err(RecvTimeoutError::Timeout) => waited += step,
        }
        if ready < windows.len() {
            if waited > LOAD_TIME {
                return Err("The picker didn't open".to_string());
            }
            continue;
        }
        let mouse = mouse_position(app);
        let under = windows
            .iter()
            .position(|(_, bounds)| mouse.is_some_and(|(x, y)| bounds.contains(x, y)))
            .or(focused)
            .unwrap_or(0);
        if focused != Some(under) {
            let _ = windows[under].0.set_focus();
            focused = Some(under);
        }
    }
}

/// In the same units as `Bounds`.
fn mouse_position(app: &AppHandle) -> Option<(f64, f64)> {
    let position = app.cursor_position().ok()?;
    // Tauri scales it by the main screen, wherever the mouse is.
    let scale = if cfg!(target_os = "macos") {
        app.primary_monitor().ok()??.scale_factor()
    } else {
        1.0
    };
    Some((position.x / scale, position.y / scale))
}

fn monitor_of(window: &WebviewWindow, monitors: &[Monitor]) -> Result<Monitor> {
    let position = window.outer_position().map_err(text)?;
    let size = window.outer_size().map_err(text)?;
    let scale = if cfg!(target_os = "macos") {
        window.scale_factor().map_err(text)?
    } else {
        1.0
    };
    let x = (f64::from(position.x) + f64::from(size.width) / 2.0) / scale;
    let y = (f64::from(position.y) + f64::from(size.height) / 2.0) / scale;
    monitors
        .iter()
        .find(|monitor| bounds_of(monitor).is_ok_and(|bounds| bounds.contains(x, y)))
        .or(monitors.first())
        .cloned()
        .ok_or_else(|| "No screen was found".to_string())
}

pub fn capture_screens(
    app: &AppHandle,
    monitors: &[Monitor],
) -> Result<(Vec<Shot>, Vec<RgbaImage>)> {
    let names = screen_names(app, monitors)?;
    // Pictures first, so they are as close to the same moment as possible.
    let pictures = monitors
        .iter()
        .map(|monitor| {
            let mut picture = monitor.capture_image().map_err(text)?;
            make_opaque(&mut picture);
            Ok(picture)
        })
        .collect::<Result<Vec<_>>>()?;
    let windows: Vec<Bounds> = open_windows()?
        .iter()
        .filter_map(|window| {
            Some(Bounds {
                x: window.x().ok()?,
                y: window.y().ok()?,
                width: window.width().ok()?,
                height: window.height().ok()?,
            })
        })
        .collect();

    let shots = monitors
        .iter()
        .zip(&pictures)
        .zip(names)
        .map(|((monitor, picture), name)| {
            Ok(shot_of(
                name,
                bounds_of(monitor)?,
                picture.dimensions(),
                &windows,
            ))
        })
        .collect::<Result<Vec<_>>>()?;
    Ok((shots, pictures))
}

/// Turns the system's units into the pixels of the picture.
fn shot_of(name: String, screen: Bounds, picture: (u32, u32), windows: &[Bounds]) -> Shot {
    let scale = f64::from(picture.0) / f64::from(screen.width);
    let pixels = |units: i32| (f64::from(units) * scale).round() as i32;
    let size = |units: u32| (f64::from(units) * scale).round() as i32;
    Shot {
        name,
        left: pixels(screen.x),
        top: pixels(screen.y),
        width: picture.0,
        height: picture.1,
        windows: windows
            .iter()
            .map(|window| Area {
                left: pixels(window.x - screen.x),
                top: pixels(window.y - screen.y),
                width: size(window.width),
                height: size(window.height),
            })
            .filter(|area| {
                area.left < picture.0 as i32
                    && area.top < picture.1 as i32
                    && area.left + area.width > 0
                    && area.top + area.height > 0
            })
            .collect(),
    }
}

pub fn capture_window(id: u32) -> Result<(Shot, RgbaImage)> {
    let window = open_windows()?
        .into_iter()
        .find(|window| window.id().is_ok_and(|found| found == id))
        .ok_or("That window isn't open anymore")?;
    let mut picture = picture_of(&window)?;
    if !make_opaque(&mut picture) {
        return Err("That window can't be captured".to_string());
    }
    Ok((window_shot(picture.dimensions()), picture))
}

/// Of a picture with only one window.
fn window_shot((width, height): (u32, u32)) -> Shot {
    Shot {
        name: String::new(),
        left: 0,
        top: 0,
        width,
        height,
        windows: vec![Area {
            left: 0,
            top: 0,
            width: width as i32,
            height: height as i32,
        }],
    }
}

#[cfg(target_os = "macos")]
fn picture_of(window: &Window) -> Result<RgbaImage> {
    use crate::window_picture;

    if window_picture::is_supported() {
        window_picture::capture(window.id().map_err(text)?)
    } else {
        window.capture_image().map_err(text)
    }
}

#[cfg(not(target_os = "macos"))]
fn picture_of(window: &Window) -> Result<RgbaImage> {
    window.capture_image().map_err(text)
}

/// Some systems leave the alpha of a picture at 0, which would show nothing. False when the picture is
/// empty.
fn make_opaque(picture: &mut RgbaImage) -> bool {
    let is_visible = picture.as_raw().iter().any(|byte| *byte != 0);
    for pixel in picture.pixels_mut() {
        pixel.0[3] = 255;
    }
    is_visible
}

/// Other programs' windows, from front to back, without the system's own bars and backgrounds.
pub fn open_windows() -> Result<Vec<Window>> {
    let own = std::process::id();
    Ok(Window::all()
        .map_err(text)?
        .into_iter()
        .filter(|window| {
            window.pid().is_ok_and(|pid| pid != own)
                && !window.is_minimized().unwrap_or(false)
                && is_app_window(window)
        })
        .collect())
}

#[cfg(target_os = "macos")]
fn is_app_window(window: &Window) -> bool {
    const SYSTEM: [&str; 6] = [
        "Window Server",
        "Dock",
        "Control Center",
        "Notification Center",
        "Spotlight",
        "WindowManager",
    ];
    window
        .app_name()
        .is_ok_and(|name| !SYSTEM.contains(&name.as_str()))
}

#[cfg(not(target_os = "macos"))]
fn is_app_window(window: &Window) -> bool {
    window.title().is_ok_and(|title| !title.is_empty())
}

fn screen_names(app: &AppHandle, monitors: &[Monitor]) -> Result<Vec<String>> {
    Ok(unique_names(&system_names(app, monitors)?))
}

fn names_of(monitors: &[Monitor]) -> Vec<(bool, String)> {
    monitors
        .iter()
        .map(|monitor| {
            let is_main = monitor.is_primary().unwrap_or(false);
            (is_main, monitor.friendly_name().unwrap_or_default())
        })
        .collect()
}

/// macOS only gives names on the main thread.
#[cfg(target_os = "macos")]
fn system_names(app: &AppHandle, monitors: &[Monitor]) -> Result<Vec<(bool, String)>> {
    let (sender, receiver) = channel();
    let monitors = monitors.to_vec();
    app.run_on_main_thread(move || {
        let _ = sender.send(names_of(&monitors));
    })
    .map_err(text)?;
    receiver.recv().map_err(text)
}

#[cfg(not(target_os = "macos"))]
fn system_names(_: &AppHandle, monitors: &[Monitor]) -> Result<Vec<(bool, String)>> {
    Ok(names_of(monitors))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_pictures_opaque() {
        let mut picture = RgbaImage::from_raw(2, 1, vec![9, 8, 7, 0, 0, 0, 0, 0]).unwrap();
        assert!(make_opaque(&mut picture));
        assert_eq!(picture.as_raw(), &[9, 8, 7, 255, 0, 0, 0, 255]);

        assert!(!make_opaque(&mut RgbaImage::new(2, 2)));
        assert!(!make_opaque(&mut RgbaImage::new(0, 0)));
    }

    #[test]
    fn cuts_a_window_out_of_its_screen() {
        let screen = RgbaImage::from_fn(4, 3, |x, y| Rgba([x as u8, y as u8, 9, 255]));
        let area = |left, top, width, height| Area {
            left,
            top,
            width,
            height,
        };
        let inside = cut_window(&screen, &area(1, 1, 2, 2)).unwrap();
        assert_eq!(inside.dimensions(), (2, 2));
        assert_eq!(inside.get_pixel(1, 1).0, [2, 2, 9, 255]);

        // Partly off the screen.
        let outside = cut_window(&screen, &area(-1, 2, 6, 3)).unwrap();
        assert_eq!(outside.dimensions(), (6, 3));
        assert_eq!(outside.get_pixel(0, 0).0, [0, 0, 0, 255]);
        assert_eq!(outside.get_pixel(1, 0).0, [0, 2, 9, 255]);
        assert_eq!(outside.get_pixel(1, 1).0, [0, 0, 0, 255]);

        assert!(cut_window(&screen, &area(0, 0, 0, 5)).is_none());
    }

    #[test]
    fn turns_points_into_pixels() {
        let screen = Bounds {
            x: -1000,
            y: 0,
            width: 1000,
            height: 500,
        };
        let inside = Bounds {
            x: -900,
            y: 50,
            width: 200,
            height: 100,
        };
        let elsewhere = Bounds { x: 10, ..inside };
        let shot = shot_of(
            "main".to_string(),
            screen,
            (2000, 1000),
            &[elsewhere, inside],
        );
        assert_eq!((shot.left, shot.top), (-2000, 0));
        assert_eq!(
            shot.windows,
            [Area {
                left: 200,
                top: 100,
                width: 400,
                height: 200
            }]
        );
    }
}
