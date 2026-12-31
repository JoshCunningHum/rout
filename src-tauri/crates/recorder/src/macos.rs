use crate::{
    Event, Input, Modifiers, Program, Result, Wanted, close,
    keys::{code_of, key_of},
    open, send,
};
use objc2_app_kit::{
    NSApplicationActivationOptions, NSApplicationActivationPolicy, NSRunningApplication,
    NSWorkspace, NSWorkspaceOpenConfiguration,
};
use objc2_core_foundation::{CFMachPort, CFRetained, CFRunLoop, kCFRunLoopDefaultMode};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventTapLocation, CGEventTapOptions,
    CGEventTapPlacement, CGEventTapProxy, CGEventType, CGPreflightListenEventAccess,
    CGRequestListenEventAccess,
};
use std::{
    cell::RefCell,
    ffi::c_void,
    ptr::{NonNull, null_mut},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{Sender, channel},
    },
    thread::{JoinHandle, spawn},
};

/// A trackpad scrolls in points. About as far as one notch of a wheel.
const POINTS_PER_NOTCH: f64 = 40.0;
/// How long until the thread notices that it has to stop, in seconds.
const CHECK_TIME: f64 = 0.1;

/// Asks to monitor input, which macOS only shows once. After that it's up to System Settings.
pub fn ask_permission() -> Result<()> {
    if CGPreflightListenEventAccess() || CGRequestListenEventAccess() {
        return Ok(());
    }
    Err("rout isn't allowed to see the mouse and keyboard yet. Turn it on in System Settings, under Privacy & Security, Input Monitoring, and start rout again".to_string())
}

/// By its name, wherever its windows are: on another desktop, minimized, or hidden.
pub fn find_program(name: &str) -> Option<Program> {
    let name = name.to_lowercase();
    let programs = NSWorkspace::sharedWorkspace().runningApplications();
    programs
        .iter()
        .filter(|program| program.activationPolicy() == NSApplicationActivationPolicy::Regular)
        .filter(|program| {
            program
                .localizedName()
                .is_some_and(|own| own.to_string().to_lowercase().contains(&name))
        })
        .find_map(|program| {
            let pid = u32::try_from(program.processIdentifier()).ok()?;
            (pid != std::process::id()).then_some(Program { pid, window: 0 })
        })
}

/// Asks for the focus. macOS can ignore that, so `insist` opens the program like the Dock does, which also
/// brings back its minimized windows.
pub fn focus(program: Program, insist: bool) {
    let running = i32::try_from(program.pid)
        .ok()
        .and_then(NSRunningApplication::runningApplicationWithProcessIdentifier);
    let Some(running) = running else {
        return;
    };
    match running.bundleURL() {
        Some(url) if insist => {
            let how = NSWorkspaceOpenConfiguration::configuration();
            how.setActivates(true);
            NSWorkspace::sharedWorkspace()
                .openApplicationAtURL_configuration_completionHandler(&url, &how, None);
        }
        _ => {
            running.activateWithOptions(NSApplicationActivationOptions::empty());
        }
    }
}

pub fn has_focus(program: Program) -> bool {
    NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .is_some_and(|front| u32::try_from(front.processIdentifier()) == Ok(program.pid))
}

/// Listens until it's dropped.
pub struct Listener {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

thread_local! {
    /// The tap of this thread, to turn it on again when macOS turns it off.
    static TAP: RefCell<Option<CFRetained<CFMachPort>>> = const { RefCell::new(None) };
}

impl Listener {
    pub fn start(wanted: Wanted, events: Sender<Event>) -> Result<Self> {
        open(wanted, events)?;
        let stop = Arc::new(AtomicBool::new(false));
        let (ready, started) = channel();
        let stopping = stop.clone();
        let thread = spawn(move || {
            let source = tap();
            let works = source.is_ok();
            let _ = ready.send(source.map(|_| ()));
            while works && !stopping.load(Ordering::Relaxed) {
                CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, CHECK_TIME, false);
            }
            TAP.with_borrow_mut(|tap| {
                if let Some(tap) = tap.take() {
                    CGEvent::tap_enable(&tap, false);
                    tap.invalidate();
                }
            });
        });
        let listener = Self {
            stop,
            thread: Some(thread),
        };
        started
            .recv()
            .map_err(|_| "Listening to the mouse and keyboard didn't start".to_string())??;
        Ok(listener)
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        close();
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

const WANTED: [CGEventType; 14] = [
    CGEventType::LeftMouseDown,
    CGEventType::LeftMouseUp,
    CGEventType::RightMouseDown,
    CGEventType::RightMouseUp,
    CGEventType::OtherMouseDown,
    CGEventType::OtherMouseUp,
    CGEventType::MouseMoved,
    CGEventType::LeftMouseDragged,
    CGEventType::RightMouseDragged,
    CGEventType::OtherMouseDragged,
    CGEventType::ScrollWheel,
    CGEventType::KeyDown,
    CGEventType::KeyUp,
    CGEventType::FlagsChanged,
];

fn tap() -> Result<()> {
    let failed = || "macOS didn't let rout listen to the mouse and keyboard".to_string();
    let mask = WANTED.iter().fold(0, |mask, kind| mask | 1_u64 << kind.0);
    // Safe: the callback only reads the event, and gets no data of ours.
    let tap = unsafe {
        CGEvent::tap_create(
            CGEventTapLocation::SessionEventTap,
            CGEventTapPlacement::HeadInsertEventTap,
            CGEventTapOptions::ListenOnly,
            mask,
            Some(on_event),
            null_mut(),
        )
    }
    .ok_or_else(failed)?;
    let source = CFMachPort::new_run_loop_source(None, Some(&tap), 0).ok_or_else(failed)?;
    CFRunLoop::current()
        .ok_or_else(failed)?
        .add_source(Some(&source), unsafe { kCFRunLoopDefaultMode });
    CGEvent::tap_enable(&tap, true);
    TAP.with_borrow_mut(|current| *current = Some(tap));
    Ok(())
}

unsafe extern "C-unwind" fn on_event(
    _: CGEventTapProxy,
    kind: CGEventType,
    event: NonNull<CGEvent>,
    _: *mut c_void,
) -> *mut CGEvent {
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        TAP.with_borrow(|tap| {
            if let Some(tap) = tap {
                CGEvent::tap_enable(tap, true);
            }
        });
    } else {
        read(kind, unsafe { event.as_ref() });
    }
    event.as_ptr()
}

fn read(kind: CGEventType, event: &CGEvent) {
    let place = CGEvent::location(Some(event));
    let flags = CGEvent::flags(Some(event));
    let modifiers = Modifiers {
        ctrl: flags.contains(CGEventFlags::MaskControl),
        alt: flags.contains(CGEventFlags::MaskAlternate),
        shift: flags.contains(CGEventFlags::MaskShift),
        meta: flags.contains(CGEventFlags::MaskCommand),
    };
    let number = |field| CGEvent::integer_value_field(Some(event), field);
    let button = |button, down| Some(Input::Button { button, down });
    let input = match kind {
        CGEventType::MouseMoved
        | CGEventType::LeftMouseDragged
        | CGEventType::RightMouseDragged
        | CGEventType::OtherMouseDragged => Some(Input::Move),
        CGEventType::LeftMouseDown => button("left", true),
        CGEventType::LeftMouseUp => button("left", false),
        CGEventType::RightMouseDown => button("right", true),
        CGEventType::RightMouseUp => button("right", false),
        CGEventType::OtherMouseDown | CGEventType::OtherMouseUp => {
            let name = match number(CGEventField::MouseEventButtonNumber) {
                2 => Some("middle"),
                3 => Some("4"),
                4 => Some("5"),
                _ => None,
            };
            name.and_then(|name| button(name, kind == CGEventType::OtherMouseDown))
        }
        CGEventType::ScrollWheel => {
            let is_trackpad = number(CGEventField::ScrollWheelEventIsContinuous) != 0;
            let notches = |lines, points| {
                if is_trackpad {
                    CGEvent::double_value_field(Some(event), points) / POINTS_PER_NOTCH
                } else {
                    number(lines) as f64
                }
            };
            Some(Input::Wheel {
                up: notches(
                    CGEventField::ScrollWheelEventDeltaAxis1,
                    CGEventField::ScrollWheelEventPointDeltaAxis1,
                ),
                // Positive is to the left on macOS.
                right: -notches(
                    CGEventField::ScrollWheelEventDeltaAxis2,
                    CGEventField::ScrollWheelEventPointDeltaAxis2,
                ),
            })
        }
        CGEventType::KeyDown | CGEventType::KeyUp => {
            if number(CGEventField::KeyboardEventAutorepeat) != 0 {
                return;
            }
            let (name, us) = key_at(number(CGEventField::KeyboardEventKeycode));
            Some(Input::Key {
                key: key_of(
                    name,
                    us,
                    typed(event),
                    modifiers.ctrl || modifiers.alt || modifiers.meta,
                ),
                code: code_of(us),
                down: kind == CGEventType::KeyDown,
            })
        }
        CGEventType::FlagsChanged => {
            let (key, down) = match number(CGEventField::KeyboardEventKeycode) {
                54 | 55 => ("Meta", modifiers.meta),
                56 | 60 => ("Shift", modifiers.shift),
                58 | 61 => ("Alt", modifiers.alt),
                59 | 62 => ("Control", modifiers.ctrl),
                _ => return,
            };
            Some(Input::Key {
                key: key.to_string(),
                code: String::new(),
                down,
            })
        }
        _ => None,
    };
    if let Some(input) = input {
        send(Some((place.x, place.y)), modifiers, input);
    }
}

fn typed(event: &CGEvent) -> Option<char> {
    let mut text = [0_u16; 4];
    let mut length = 0;
    // Safe: both pointers are to variables of ours, and the length is the size of the array.
    unsafe {
        CGEvent::keyboard_get_unicode_string(
            Some(event),
            text.len() as _,
            &mut length,
            text.as_mut_ptr(),
        );
    }
    let mut characters = char::decode_utf16(text.into_iter().take(length as usize));
    let first = characters.next()?.ok()?;
    characters.next().is_none().then_some(first)
}

/// By its place on the keyboard: a name, or the character on a US keyboard.
fn key_at(code: i64) -> (Option<&'static str>, Option<char>) {
    const CHARACTERS: &[u8; 51] = b"asdfhgzxcv\0bqweryt123465=97-80]ou[ip\0lj'k;\\,/nm.\0\0`";
    let name = match code {
        36 | 76 => "Enter",
        48 => "Tab",
        49 => " ",
        51 => "Backspace",
        53 => "Escape",
        114 => "Insert",
        115 => "Home",
        116 => "PageUp",
        117 => "Delete",
        119 => "End",
        121 => "PageDown",
        123 => "ArrowLeft",
        124 => "ArrowRight",
        125 => "ArrowDown",
        126 => "ArrowUp",
        122 => "F1",
        120 => "F2",
        99 => "F3",
        118 => "F4",
        96 => "F5",
        97 => "F6",
        98 => "F7",
        100 => "F8",
        101 => "F9",
        109 => "F10",
        103 => "F11",
        111 => "F12",
        105 => "F13",
        107 => "F14",
        113 => "F15",
        106 => "F16",
        64 => "F17",
        79 => "F18",
        80 => "F19",
        90 => "F20",
        _ => {
            let character = usize::try_from(code)
                .ok()
                .and_then(|code| CHARACTERS.get(code))
                .filter(|character| **character != 0)
                .map(|character| char::from(*character));
            return (None, character);
        }
    };
    (Some(name), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_keys_by_their_place() {
        let expected = [
            (0, 'a'),
            (9, 'v'),
            (11, 'b'),
            (17, 't'),
            (18, '1'),
            (22, '6'),
            (29, '0'),
            (35, 'p'),
            (37, 'l'),
            (40, 'k'),
            (43, ','),
            (46, 'm'),
            (47, '.'),
            (50, '`'),
        ];
        for (code, character) in expected {
            assert_eq!(key_at(code), (None, Some(character)), "{code}");
        }
        assert_eq!(key_at(101), (Some("F9"), None));
        assert_eq!(key_at(10), (None, None));
        assert_eq!(key_at(500), (None, None));
    }
}
