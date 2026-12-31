//! Recording what the user does in other programs. The app turns it into nodes. See docs/design/actions.md,
//! Recording.
//!
//! What is typed can be a password, so events stay in memory, are never logged, and a small window shows for
//! as long as anything is recorded. It's one of the picker's, so picking and recording can't overlap.

use crate::capture::{
    Event, HIDE_TIME, Picker, Restore, Result, cancel_when_closed, open_windows, text,
};
use recorder::{Input, Listener, Program, Wanted};
use screen::{Rect, Screen, active_window, screens};
use serde::Serialize;
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc::channel,
    },
    thread::{scope, sleep},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_log::log::{info, warn};
use xcap::{Monitor, Window};

/// Also shown in `PickerRecord.vue`.
pub const STOP_KEY: &str = "F9";
const BAR: &str = "picker-record";
/// What `stop_recording` answers, to tell it from the bar.
const OWN_WINDOW: &str = "own-window";
const BAR_SIZE: (f64, f64) = (240.0, 44.0);
/// From the top of the screen, below the menu bar of macOS.
const BAR_TOP: f64 = 48.0;
/// How often to look which window has the focus.
const WINDOW_TIME: Duration = Duration::from_millis(150);
/// How long another program gets to come to the front, each time it's asked.
const FOCUS_TIME: Duration = Duration::from_millis(1000);

#[derive(Clone, Copy, Serialize)]
struct Area {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

/// From this time on, this window had the focus.
#[derive(Serialize)]
struct Focused {
    time: f64,
    area: Option<Area>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    /// With their places in real pixels on the whole desktop.
    events: Vec<recorder::Event>,
    windows: Vec<Focused>,
    screens: Vec<ScreenArea>,
    /// With the button instead of the key, so the mouse went to the bar.
    stopped_on_bar: bool,
}

/// The same as in app/lib/recording/paths.ts.
#[derive(Serialize)]
pub struct ScreenArea {
    name: String,
    left: i32,
    top: i32,
    width: i32,
    height: i32,
}

impl From<&Screen> for ScreenArea {
    fn from(screen: &Screen) -> Self {
        Self {
            name: screen.name.clone(),
            left: screen.area.left,
            top: screen.area.top,
            width: screen.area.width(),
            height: screen.area.height(),
        }
    }
}

/// Where the screens are, to show a path.
#[tauri::command]
pub async fn screen_areas(app: AppHandle) -> Result<Vec<ScreenArea>> {
    tauri::async_runtime::spawn_blocking(move || {
        on_main_thread(&app, || {
            screens().map(|screens| screens.iter().map(ScreenArea::from).collect())
        })?
    })
    .await
    .map_err(text)?
}

/// Whether a recording is going on, also when the page that started it is gone.
#[tauri::command]
pub fn is_recording(app: AppHandle) -> bool {
    app.get_webview_window(BAR).is_some()
}

/// Ends the recording from rout's own window, in case the bar can't be reached.
#[tauri::command]
pub fn stop_recording(app: AppHandle, discard: bool) {
    // Not a pick, which has its own way to end.
    if is_recording(app.clone()) {
        app.state::<Picker>().send(if discard {
            Event::Canceled
        } else {
            Event::Done(OWN_WINDOW.into())
        });
    }
}

/// Records until it's stopped. Null when it was discarded.
#[tauri::command]
pub async fn start_recording(
    app: AppHandle,
    window: WebviewWindow,
    switch_to: Option<String>,
    mouse: bool,
    keyboard: bool,
) -> Result<Option<Recording>> {
    tauri::async_runtime::spawn_blocking(move || {
        let wanted = Wanted { mouse, keyboard };
        run(&app, &window, switch_to.as_deref(), wanted)
    })
    .await
    .map_err(text)?
}

fn run(
    app: &AppHandle,
    window: &WebviewWindow,
    switch_to: Option<&str>,
    wanted: Wanted,
) -> Result<Option<Recording>> {
    recorder::ask_permission()?;
    let target = match switch_to {
        Some(name) => Some(
            find_program(app, name)?
                .ok_or_else(|| format!("No open window or app is called \"{name}\""))?,
        ),
        None => None,
    };

    let (mut restore, stops) = Restore::start(app, window)?;
    app.global_shortcut()
        .on_shortcut(STOP_KEY, |app, _, event| {
            if event.state == ShortcutState::Pressed {
                app.state::<Picker>().send(Event::Key);
            }
        })
        .map_err(|error| format!("{STOP_KEY} can't be used: {error}"))?;
    if let (Some(target), Some(name)) = (target, switch_to) {
        // rout's windows stay where they are, behind the other program. Only the program with the focus can
        // hand it over, and a window that disappears makes some systems go back to where it was.
        switch(app, target, name)?;
    } else {
        restore.hide_windows()?;
        sleep(HIDE_TIME);
        // On macOS, rout keeps the focus while its windows are hidden.
        let next = open_windows()?
            .iter()
            .find(|window| is_in_view(window))
            .and_then(program_of);
        if let Some(next) = next {
            bring_forward(app, next)?;
        }
    }
    let bar = open_bar(app)?;
    sleep(HIDE_TIME);
    if let (Some(target), Some(name)) = (target, switch_to) {
        // The bar could have taken the focus.
        switch(app, target, name)?;
    }

    let screens = screens()?;
    let bar = area_of(&bar)?;
    let (sender, received) = channel();
    let start = Instant::now();
    let listener = Listener::start(wanted, sender)?;
    info!("Recording started");
    let windows = Mutex::new(Vec::new());
    let done = Arc::new(AtomicBool::new(false));
    let stop = scope(|threads| {
        threads.spawn(|| {
            while !done.load(Ordering::Relaxed) {
                watch_focus(&screens, bar, start, &windows);
                sleep(WINDOW_TIME);
            }
        });
        let stop = loop {
            match stops.recv() {
                Ok(Event::Ready) => {}
                other => break other,
            }
        };
        done.store(true, Ordering::Relaxed);
        stop
    });
    drop(listener);

    let (stopped_on_bar, in_own_window) = match stop.map_err(text)? {
        Event::Canceled => {
            info!("Recording discarded");
            return Ok(None);
        }
        Event::Done(result) => (true, result == OWN_WINDOW),
        _ => (false, false),
    };
    let mut events: Vec<_> = received
        .try_iter()
        .map(|event| in_pixels(event, &screens))
        .filter(|event| !is_ours(event, bar))
        .collect();
    if in_own_window {
        cut_last_press(&mut events);
    }
    info!("Recording stopped with {} events", events.len());
    let windows = windows
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    Ok(Some(Recording {
        events,
        windows,
        screens: screens.iter().map(ScreenArea::from).collect(),
        stopped_on_bar,
    }))
}

fn switch(app: &AppHandle, target: Program, name: &str) -> Result<()> {
    if bring_forward(app, target)? {
        Ok(())
    } else {
        Err(format!(
            "\"{name}\" didn't come to the front, so nothing was recorded"
        ))
    }
}

/// The exact name or title wins, so that an app isn't confused with a page about it. What isn't on the screen
/// right now comes last.
fn find_program(app: &AppHandle, name: &str) -> Result<Option<Program>> {
    let name = name.trim().to_string();
    let windows = open_windows()?;
    let texts: Vec<_> = windows
        .iter()
        .map(|window| {
            (
                window.app_name().unwrap_or_default(),
                window.title().unwrap_or_default(),
            )
        })
        .collect();
    match best_match(&texts, &name).and_then(|index| program_of(&windows[index])) {
        Some(program) => Ok(Some(program)),
        None => on_main_thread(app, move || recorder::find_program(&name)),
    }
}

/// `windows` are the names of their apps, and their titles.
fn best_match(windows: &[(String, String)], name: &str) -> Option<usize> {
    let name = name.to_lowercase();
    let find = |matches: &dyn Fn(&str, &str) -> bool| {
        windows
            .iter()
            .position(|(app, title)| matches(&app.to_lowercase(), &title.to_lowercase()))
    };
    find(&|app, _| app == name)
        .or_else(|| find(&|_, title| title == name))
        .or_else(|| find(&|app, _| app.contains(&name)))
        .or_else(|| find(&|_, title| title.contains(&name)))
}

/// Not just a corner of it, which is how some programs put windows away.
fn is_in_view(window: &Window) -> bool {
    /// In the system's own units.
    const LEAST: i32 = 50;
    let Ok(monitors) = Monitor::all() else {
        return false;
    };
    let area = |x: i32, y: i32, width: u32, height: u32| Rect {
        left: x,
        top: y,
        right: x.saturating_add(width as i32),
        bottom: y.saturating_add(height as i32),
    };
    let (Ok(x), Ok(y), Ok(width), Ok(height)) =
        (window.x(), window.y(), window.width(), window.height())
    else {
        return false;
    };
    let window = area(x, y, width, height);
    monitors.iter().any(|monitor| {
        let (Ok(x), Ok(y), Ok(width), Ok(height)) =
            (monitor.x(), monitor.y(), monitor.width(), monitor.height())
        else {
            return false;
        };
        window
            .shared(&area(x, y, width, height))
            .is_some_and(|part| part.width() >= LEAST && part.height() >= LEAST)
    })
}

/// Has the focus, and a window that can be seen.
fn is_forward(app: &AppHandle, program: Program) -> Result<bool> {
    let has_focus = on_main_thread(app, move || recorder::has_focus(program))?;
    Ok(has_focus
        && open_windows()?
            .iter()
            .any(|window| window.pid().is_ok_and(|pid| pid == program.pid) && is_in_view(window)))
}

fn program_of(window: &Window) -> Option<Program> {
    Some(Program {
        pid: window.pid().ok()?,
        window: window.id().ok()?,
    })
}

/// Waits until the program is in front. False when it didn't get there.
fn bring_forward(app: &AppHandle, program: Program) -> Result<bool> {
    let pid = program.pid;
    if is_forward(app, program)? {
        return Ok(true);
    }
    for insist in [false, true] {
        on_main_thread(app, move || recorder::focus(program, insist))?;
        let asked = Instant::now();
        while asked.elapsed() < FOCUS_TIME {
            sleep(Duration::from_millis(50));
            if is_forward(app, program)? {
                info!("Switched to process {pid}, insisting: {insist}");
                return Ok(true);
            }
        }
    }
    let has_focus = on_main_thread(app, move || recorder::has_focus(program))?;
    warn!("Process {pid} didn't come forward. It has the focus: {has_focus}");
    Ok(false)
}

fn on_main_thread<T: Send + 'static>(
    app: &AppHandle,
    run: impl FnOnce() -> T + Send + 'static,
) -> Result<T> {
    let (sender, receiver) = channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(run());
    })
    .map_err(text)?;
    receiver.recv().map_err(text)
}

/// The time, and buttons to stop or discard. It never takes the focus from the recorded program.
fn open_bar(app: &AppHandle) -> Result<WebviewWindow> {
    let monitor = app
        .primary_monitor()
        .map_err(text)?
        .ok_or("No screen was found")?;
    let scale = monitor.scale_factor();
    let left = f64::from(monitor.position().x) / scale;
    let top = f64::from(monitor.position().y) / scale;
    let width = f64::from(monitor.size().width) / scale;
    let bar = WebviewWindowBuilder::new(app, BAR, WebviewUrl::App("pick?record=1".into()))
        .title("rout")
        .inner_size(BAR_SIZE.0, BAR_SIZE.1)
        .position(left + (width - BAR_SIZE.0) / 2.0, top + BAR_TOP)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .build()
        .map_err(text)?;
    cancel_when_closed(&bar);
    Ok(bar)
}

fn area_of(window: &WebviewWindow) -> Result<Area> {
    let position = window.outer_position().map_err(text)?;
    let size = window.outer_size().map_err(text)?;
    Ok(Area {
        left: position.x,
        top: position.y,
        right: position.x + size.width as i32,
        bottom: position.y + size.height as i32,
    })
}

/// Notes the focused window when it changed or moved.
fn watch_focus(screens: &[Screen], bar: Area, start: Instant, windows: &Mutex<Vec<Focused>>) {
    let time = start.elapsed().as_secs_f64() * 1000.0;
    let area = active_window(screens)
        .ok()
        .map(|rect: Rect| Area {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
        })
        .filter(|area| !is_same(*area, bar));
    let mut windows = windows
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let is_known = windows
        .last()
        .is_some_and(|last: &Focused| match (last.area, area) {
            (Some(last), Some(area)) => is_same(last, area),
            (None, None) => true,
            _ => false,
        });
    if !is_known {
        windows.push(Focused { time, area });
    }
}

fn is_same(one: Area, other: Area) -> bool {
    (one.left, one.top, one.right, one.bottom) == (other.left, other.top, other.right, other.bottom)
}

fn in_pixels(mut event: recorder::Event, screens: &[Screen]) -> recorder::Event {
    (event.x, event.y) = screen::point_in_pixels(screens, event.x, event.y);
    event
}

/// The press on Stop in rout's own window.
fn cut_last_press(events: &mut Vec<recorder::Event>) {
    let last = events
        .iter()
        .rposition(|event| matches!(event.input, Input::Button { down: true, .. }));
    if let Some(last) = last {
        events.truncate(last);
    }
}

/// The stop key, and whatever the mouse does on the bar.
fn is_ours(event: &recorder::Event, bar: Area) -> bool {
    match &event.input {
        Input::Key { key, .. } => key == STOP_KEY,
        _ => {
            event.x >= f64::from(bar.left)
                && event.x < f64::from(bar.right)
                && event.y >= f64::from(bar.top)
                && event.y < f64::from(bar.bottom)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use recorder::Modifiers;

    fn event(x: f64, input: Input) -> recorder::Event {
        recorder::Event {
            time: 0.0,
            x,
            y: 5.0,
            modifiers: Modifiers::default(),
            input,
        }
    }

    fn key(key: &str) -> Input {
        Input::Key {
            key: key.to_string(),
            code: String::new(),
            down: true,
        }
    }

    #[test]
    fn leaves_out_the_bar_and_the_stop_key() {
        let bar = Area {
            left: 10,
            top: 0,
            right: 20,
            bottom: 10,
        };
        assert!(is_ours(&event(10.0, Input::Move), bar));
        assert!(!is_ours(&event(20.0, Input::Move), bar));
        // A key counts wherever the mouse is.
        assert!(!is_ours(&event(10.0, key("a")), bar));
        assert!(is_ours(&event(50.0, key(STOP_KEY)), bar));
    }

    #[test]
    fn prefers_the_app_over_a_page_about_it() {
        let windows = [
            ("Browser", "Notes - Search"),
            ("Notes", ""),
            ("Notes Pro", ""),
        ]
        .map(|(app, title)| (app.to_string(), title.to_string()));
        assert_eq!(best_match(&windows, "notes"), Some(1));
        assert_eq!(best_match(&windows, "notes - search"), Some(0));
        assert_eq!(best_match(&windows, "pro"), Some(2));
        assert_eq!(best_match(&windows, "search"), Some(0));
        assert_eq!(best_match(&windows, "other"), None);
    }

    #[test]
    fn cuts_the_press_that_stopped_it() {
        let press = |down| Input::Button {
            button: "left",
            down,
        };
        let mut events = vec![
            event(1.0, press(true)),
            event(1.0, press(false)),
            event(2.0, press(true)),
            event(3.0, Input::Move),
        ];
        cut_last_press(&mut events);
        assert_eq!(events.len(), 2);
    }

    #[test]
    fn has_the_shape_that_the_app_reads() {
        let json = serde_json::to_value(event(1.0, key("a"))).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "time": 0.0, "x": 1.0, "y": 5.0, "kind": "key", "key": "a", "code": "", "down": true,
                "ctrlKey": false, "altKey": false, "shiftKey": false, "metaKey": false
            })
        );
    }
}
