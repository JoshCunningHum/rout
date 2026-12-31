use crate::{
    Event, Input, Modifiers, Program, Result, Wanted, close,
    keys::{code_of, key_of},
    open, send,
};
use std::{
    cell::Cell,
    ptr::null_mut,
    sync::mpsc::{Sender, channel},
    thread::{JoinHandle, spawn},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId},
    UI::{
        Input::KeyboardAndMouse::{
            GetKeyState, GetKeyboardLayout, ToUnicodeEx, VK_CAPITAL, VK_CONTROL, VK_MENU, VK_SHIFT,
        },
        WindowsAndMessaging::{
            CallNextHookEx, EnumWindows, GetForegroundWindow, GetMessageW, GetWindowTextW,
            GetWindowThreadProcessId, HHOOK, IsIconic, IsWindowVisible, KBDLLHOOKSTRUCT,
            LLKHF_INJECTED, LLMHF_INJECTED, MSG, MSLLHOOKSTRUCT, PM_NOREMOVE, PeekMessageW,
            PostThreadMessageW, SW_RESTORE, SetForegroundWindow, SetWindowsHookExW, ShowWindow,
            UnhookWindowsHookEx, WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_LBUTTONDOWN,
            WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE,
            WM_MOUSEWHEEL, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_XBUTTONDOWN,
            WM_XBUTTONUP,
        },
    },
};

/// What Windows calls one notch of a wheel.
const NOTCH: f64 = 120.0;

/// Windows doesn't ask for one.
pub fn ask_permission() -> Result<()> {
    Ok(())
}

/// By its title, also when it's minimized or on another desktop. Those are cloaked, not invisible.
pub fn find_program(name: &str) -> Option<Program> {
    struct Search {
        name: String,
        found: Option<Program>,
    }

    /// Answers 0 to stop.
    unsafe extern "system" fn look(window: HWND, search: LPARAM) -> i32 {
        // Safe: this is the search below, which outlives the call that uses it.
        let search = unsafe { &mut *(search as *mut Search) };
        let mut title = [0_u16; 512];
        let mut pid = 0;
        let length = unsafe {
            if IsWindowVisible(window) == 0 {
                return 1;
            }
            GetWindowThreadProcessId(window, &mut pid);
            GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32)
        };
        let title = String::from_utf16_lossy(&title[..usize::try_from(length).unwrap_or(0)]);
        if pid == std::process::id() || !title.to_lowercase().contains(&search.name) {
            return 1;
        }
        search.found = Some(Program {
            pid,
            window: window as usize as u32,
        });
        0
    }

    let mut search = Search {
        name: name.to_lowercase(),
        found: None,
    };
    unsafe { EnumWindows(Some(look), &raw mut search as LPARAM) };
    search.found
}

/// Asks for the focus, which Windows only gives to a program that has it now. It also goes to the window's
/// desktop. There is no other way to `insist`.
pub fn focus(program: Program, _insist: bool) {
    let window = program.window as usize as _;
    // Safe: a window that is gone only makes these fail.
    unsafe {
        if IsIconic(window) != 0 {
            ShowWindow(window, SW_RESTORE);
        }
        SetForegroundWindow(window);
    }
}

pub fn has_focus(program: Program) -> bool {
    let mut pid = 0;
    // Safe: without a window, this leaves the 0.
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut pid) };
    pid == program.pid
}

/// Listens until it's dropped.
pub struct Listener {
    thread_id: u32,
    thread: Option<JoinHandle<()>>,
}

impl Listener {
    pub fn start(wanted: Wanted, events: Sender<Event>) -> Result<Self> {
        open(wanted, events)?;
        let (ready, started) = channel();
        // The hooks are called on the thread that sets them, while it waits for messages.
        let thread = spawn(move || unsafe {
            let mut message: MSG = std::mem::zeroed();
            // Makes the queue, so that a message to stop can't come too early.
            PeekMessageW(&mut message, null_mut(), 0, 0, PM_NOREMOVE);
            let module = GetModuleHandleW(std::ptr::null());
            let hooks: [HHOOK; 2] = [
                SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), module, 0),
                SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), module, 0),
            ];
            let works = hooks.iter().all(|hook| !hook.is_null());
            let _ = ready.send(works.then(|| GetCurrentThreadId()));
            while works && GetMessageW(&mut message, null_mut(), 0, 0) > 0 {}
            for hook in hooks.into_iter().filter(|hook| !hook.is_null()) {
                UnhookWindowsHookEx(hook);
            }
        });
        match started.recv() {
            Ok(Some(thread_id)) => Ok(Self {
                thread_id,
                thread: Some(thread),
            }),
            _ => {
                close();
                Err("Windows didn't let rout listen to the mouse and keyboard".to_string())
            }
        }
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        close();
        // Safe: the thread and its queue exist until this message ends it.
        unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0) };
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

thread_local! {
    /// The system's own state isn't up to date yet inside a hook, so the modifiers are kept here.
    static HELD: Cell<Modifiers> = const { Cell::new(Modifiers { ctrl: false, alt: false, shift: false, meta: false }) };
    /// AltGr, which types characters. Windows also presses the left Ctrl for it.
    static ALT_GR: Cell<bool> = const { Cell::new(false) };
    /// To leave out what comes again while a key is held.
    static DOWN: Cell<[bool; 256]> = const { Cell::new([false; 256]) };
}

unsafe extern "system" fn on_key(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
    if code >= 0 {
        // Safe: this is what the data is for this kind of hook.
        let info = unsafe { &*(data as *const KBDLLHOOKSTRUCT) };
        // What another program presses isn't the user's.
        if info.flags & LLKHF_INJECTED == 0 {
            let message = message as u32;
            read_key(info, message == WM_KEYDOWN || message == WM_SYSKEYDOWN);
        }
    }
    unsafe { CallNextHookEx(null_mut(), code, message, data) }
}

fn read_key(info: &KBDLLHOOKSTRUCT, down: bool) {
    /// The scan code of the Ctrl that comes with AltGr.
    const ALT_GR_CTRL: u32 = 0x21d;
    if info.scanCode == ALT_GR_CTRL {
        ALT_GR.set(down);
        return;
    }
    let Ok(code) = u8::try_from(info.vkCode) else {
        return;
    };
    let mut pressed = DOWN.get();
    if down && pressed[usize::from(code)] {
        return;
    }
    pressed[usize::from(code)] = down;
    DOWN.set(pressed);

    let mut held = HELD.get();
    let either = |one: usize, other: usize| pressed[one] || pressed[other];
    let modifier = match code {
        0xa0 | 0xa1 => {
            held.shift = either(0xa0, 0xa1);
            Some("Shift")
        }
        0xa2 | 0xa3 => {
            held.ctrl = either(0xa2, 0xa3);
            Some("Control")
        }
        0xa4 | 0xa5 => {
            held.alt = !ALT_GR.get() && either(0xa4, 0xa5);
            Some("Alt")
        }
        0x5b | 0x5c => {
            held.meta = either(0x5b, 0x5c);
            Some("Meta")
        }
        _ => None,
    };
    HELD.set(held);

    let (key, code) = match modifier {
        Some(name) => (name.to_string(), String::new()),
        None => {
            let (name, us) = key_at(code);
            let is_shortcut = held.ctrl || held.alt || held.meta;
            let typed = typed(info, held.shift, pressed[0xa5] && !held.alt);
            (key_of(name, us, typed, is_shortcut), code_of(us))
        }
    };
    send(None, held, Input::Key { key, code, down });
}

/// What the key writes on the layout of the active window.
fn typed(info: &KBDLLHOOKSTRUCT, shift: bool, alt_gr: bool) -> Option<char> {
    /// Leaves an accent that is waiting for its letter alone. Since Windows 10, version 1607.
    const KEEP_STATE: u32 = 4;
    let mut state = [0_u8; 256];
    if shift {
        state[usize::from(VK_SHIFT)] = 0x80;
    }
    if alt_gr {
        state[usize::from(VK_CONTROL)] = 0x80;
        state[usize::from(VK_MENU)] = 0x80;
    }
    let mut text = [0_u16; 4];
    // Safe: the pointers are to arrays of ours, with their sizes.
    let length = unsafe {
        state[usize::from(VK_CAPITAL)] = (GetKeyState(i32::from(VK_CAPITAL)) & 1) as u8;
        let layout = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), null_mut()));
        ToUnicodeEx(
            info.vkCode,
            info.scanCode,
            state.as_ptr(),
            text.as_mut_ptr(),
            text.len() as i32,
            KEEP_STATE,
            layout,
        )
    };
    if length != 1 {
        return None;
    }
    char::decode_utf16([text[0]]).next()?.ok()
}

unsafe extern "system" fn on_mouse(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
    if code >= 0 {
        // Safe: this is what the data is for this kind of hook.
        let info = unsafe { &*(data as *const MSLLHOOKSTRUCT) };
        if info.flags & LLMHF_INJECTED == 0
            && let Some(input) = mouse_input(message as u32, info.mouseData)
        {
            let place = (f64::from(info.pt.x), f64::from(info.pt.y));
            send(Some(place), HELD.get(), input);
        }
    }
    unsafe { CallNextHookEx(null_mut(), code, message, data) }
}

fn mouse_input(message: u32, data: u32) -> Option<Input> {
    // The upper half: how far the wheel turned, or which of the extra buttons.
    let extra = (data >> 16) as u16;
    let notches = f64::from(extra as i16) / NOTCH;
    let (button, down) = match message {
        WM_MOUSEMOVE => return Some(Input::Move),
        WM_MOUSEWHEEL => {
            return Some(Input::Wheel {
                up: notches,
                right: 0.0,
            });
        }
        WM_MOUSEHWHEEL => {
            return Some(Input::Wheel {
                up: 0.0,
                right: notches,
            });
        }
        WM_LBUTTONDOWN => ("left", true),
        WM_LBUTTONUP => ("left", false),
        WM_RBUTTONDOWN => ("right", true),
        WM_RBUTTONUP => ("right", false),
        WM_MBUTTONDOWN => ("middle", true),
        WM_MBUTTONUP => ("middle", false),
        WM_XBUTTONDOWN | WM_XBUTTONUP => (
            if extra == 1 { "4" } else { "5" },
            message == WM_XBUTTONDOWN,
        ),
        _ => return None,
    };
    Some(Input::Button { button, down })
}

/// By its virtual key code: a name, or the character on a US keyboard.
fn key_at(code: u8) -> (Option<&'static str>, Option<char>) {
    const FUNCTION_KEYS: [&str; 24] = [
        "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "F13", "F14",
        "F15", "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23", "F24",
    ];
    let name = match code {
        0x08 => "Backspace",
        0x09 => "Tab",
        0x0d => "Enter",
        0x1b => "Escape",
        0x20 => " ",
        0x21 => "PageUp",
        0x22 => "PageDown",
        0x23 => "End",
        0x24 => "Home",
        0x25 => "ArrowLeft",
        0x26 => "ArrowUp",
        0x27 => "ArrowRight",
        0x28 => "ArrowDown",
        0x2d => "Insert",
        0x2e => "Delete",
        0x70..=0x87 => FUNCTION_KEYS[usize::from(code - 0x70)],
        _ => {
            let character = match code {
                b'0'..=b'9' | b'A'..=b'Z' => char::from(code.to_ascii_lowercase()),
                0x60..=0x69 => char::from(code - 0x60 + b'0'),
                0x6a => '*',
                0x6b => '+',
                0x6d => '-',
                0x6e => '.',
                0x6f => '/',
                0xba => ';',
                0xbb => '=',
                0xbc => ',',
                0xbd => '-',
                0xbe => '.',
                0xbf => '/',
                0xc0 => '`',
                0xdb => '[',
                0xdc => '\\',
                0xdd => ']',
                0xde => '\'',
                _ => return (None, None),
            };
            return (None, Some(character));
        }
    };
    (Some(name), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_keys() {
        assert_eq!(key_at(b'T'), (None, Some('t')));
        assert_eq!(key_at(0x78), (Some("F9"), None));
        assert_eq!(key_at(0x65), (None, Some('5')));
    }

    #[test]
    fn reads_the_mouse() {
        let down = (-120_i16 as u16 as u32) << 16;
        assert_eq!(
            mouse_input(WM_MOUSEWHEEL, down),
            Some(Input::Wheel {
                up: -1.0,
                right: 0.0
            })
        );
        assert_eq!(
            mouse_input(WM_XBUTTONDOWN, 2 << 16),
            Some(Input::Button {
                button: "5",
                down: true
            })
        );
    }
}
