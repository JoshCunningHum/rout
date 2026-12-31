//! Listens to the mouse and keyboard, in every program. It never changes or blocks what is pressed.
//! See docs/design/actions.md, Recording.
//!
//! What is typed can be private, so events only go to whoever started the listener and are never logged.

use serde::Serialize;
use std::{
    sync::{Mutex, MutexGuard, mpsc::Sender},
    time::Instant,
};

mod keys;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod system;
#[cfg(windows)]
#[path = "windows.rs"]
mod system;

pub use system::{Listener, ask_permission, find_program, focus, has_focus};

pub type Result<T> = std::result::Result<T, String>;

/// What to bring to the front. macOS only goes by the program, and Windows by the window.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Program {
    pub pid: u32,
    pub window: u32,
}

/// What to listen to. The rest is dropped at once.
#[derive(Clone, Copy)]
pub struct Wanted {
    pub mouse: bool,
    pub keyboard: bool,
}

/// Holding still is the same as no movement, and a path has 500 points per second.
const MOVE_GAP_MS: f64 = 2.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Modifiers {
    #[serde(rename = "ctrlKey")]
    pub ctrl: bool,
    #[serde(rename = "altKey")]
    pub alt: bool,
    #[serde(rename = "shiftKey")]
    pub shift: bool,
    #[serde(rename = "metaKey")]
    pub meta: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Input {
    Move,
    Button {
        button: &'static str,
        down: bool,
    },
    /// In notches, up and to the right.
    Wheel {
        up: f64,
        right: f64,
    },
    /// `key` and `code` are the same as in a browser's `KeyboardEvent`.
    Key {
        key: String,
        code: String,
        down: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Event {
    /// In ms since the listener started.
    pub time: f64,
    /// Where the mouse is, in the system's own units: points on macOS, and pixels on Windows.
    pub x: f64,
    pub y: f64,
    #[serde(flatten)]
    pub modifiers: Modifiers,
    #[serde(flatten)]
    pub input: Input,
}

/// Where events go. The system calls back without a way to pass this along, so there is only one.
struct Target {
    wanted: Wanted,
    events: Sender<Event>,
    start: Instant,
    last_move: f64,
    /// The last known place, for keys.
    at: (f64, f64),
}

static TARGET: Mutex<Option<Target>> = Mutex::new(None);

fn target() -> MutexGuard<'static, Option<Target>> {
    TARGET
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn open(wanted: Wanted, events: Sender<Event>) -> Result<()> {
    let mut target = target();
    if target.is_some() {
        return Err("Something is already being recorded".to_string());
    }
    *target = Some(Target {
        wanted,
        events,
        start: Instant::now(),
        last_move: f64::NEG_INFINITY,
        at: (0.0, 0.0),
    });
    Ok(())
}

fn close() {
    *target() = None;
}

fn send(at: Option<(f64, f64)>, modifiers: Modifiers, input: Input) {
    let mut target = target();
    let Some(target) = target.as_mut() else {
        return;
    };
    let time = target.start.elapsed().as_secs_f64() * 1000.0;
    if let Some(at) = at {
        target.at = at;
    }
    let is_wanted = match input {
        Input::Key { .. } => target.wanted.keyboard,
        _ => target.wanted.mouse,
    };
    if !is_wanted {
        return;
    }
    if input == Input::Move {
        if time - target.last_move < MOVE_GAP_MS {
            return;
        }
        target.last_move = time;
    }
    let (x, y) = target.at;
    // Nobody is left to tell once the recording has ended.
    let _ = target.events.send(Event {
        time,
        x,
        y,
        modifiers,
        input,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    const BOTH: Wanted = Wanted {
        mouse: true,
        keyboard: true,
    };
    static LISTENER: Mutex<()> = Mutex::new(());

    #[test]
    fn drops_what_is_not_wanted() {
        let _one_at_a_time = LISTENER.lock();
        let key = Input::Key {
            key: "a".into(),
            code: "KeyA".into(),
            down: true,
        };
        for (mouse, expected) in [(true, Input::Move), (false, key.clone())] {
            let (sender, events) = channel();
            let wanted = Wanted {
                mouse,
                keyboard: !mouse,
            };
            open(wanted, sender).unwrap();
            send(Some((1.0, 2.0)), Modifiers::default(), Input::Move);
            send(None, Modifiers::default(), key.clone());
            close();
            let inputs: Vec<_> = events.iter().map(|event| event.input).collect();
            assert_eq!(inputs, [expected]);
        }
    }

    #[test]
    fn sends_until_closed_and_thins_out_movement() {
        let (sender, events) = channel();
        let _one_at_a_time = LISTENER.lock();
        open(BOTH, sender.clone()).unwrap();
        assert!(open(BOTH, sender).is_err());
        for _ in 0..50 {
            send(Some((3.0, 4.0)), Modifiers::default(), Input::Move);
        }
        let key = Input::Key {
            key: "a".into(),
            code: "KeyA".into(),
            down: true,
        };
        send(None, Modifiers::default(), key.clone());
        close();
        send(None, Modifiers::default(), key.clone());

        let events: Vec<_> = events.iter().collect();
        assert!(events.len() < 50);
        assert_eq!(events[0].input, Input::Move);
        let last = events.last().unwrap();
        assert_eq!((last.x, last.y, &last.input), (3.0, 4.0, &key));
    }
}
