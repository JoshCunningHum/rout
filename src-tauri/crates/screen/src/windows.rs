//! The focused window. xcap could find it in its list of windows, but leaves some out there, such as the ones that another
//! program hides or that have no title.

use crate::{Rect, Result};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, RECT},
    Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute},
    System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    },
    UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId},
};

pub fn focused() -> Result<Rect> {
    // SAFETY: It takes nothing.
    let window = unsafe { GetForegroundWindow() };
    if window.is_null() {
        return Err("No window has the focus".to_string());
    }
    frame(window)
        .or_else(|| whole(window))
        .ok_or_else(|| match program(window) {
            Some(name) => format!("Windows doesn't say where the focused window of {name} is"),
            None => "Windows doesn't say where the focused window is".to_string(),
        })
}

const EMPTY: RECT = RECT {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
};

fn used(area: RECT) -> Option<Rect> {
    let area = Rect {
        left: area.left,
        top: area.top,
        right: area.right,
        bottom: area.bottom,
    };
    (area.width() > 0 && area.height() > 0).then_some(area)
}

/// Without the invisible border that Windows puts around a window.
fn frame(window: HWND) -> Option<Rect> {
    let mut area = EMPTY;
    // SAFETY: The size is the one of `area`, which lives until this is done. A window that is gone gives an error.
    let result = unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&raw mut area).cast(),
            size_of::<RECT>() as u32,
        )
    };
    (result == 0).then(|| used(area)).flatten()
}

fn whole(window: HWND) -> Option<Rect> {
    let mut area = EMPTY;
    // SAFETY: `area` lives until this is done. A window that is gone gives an error.
    let works = unsafe { GetWindowRect(window, &mut area) } != 0;
    works.then(|| used(area)).flatten()
}

/// The file name of the program that a window belongs to.
fn program(window: HWND) -> Option<String> {
    let mut pid = 0;
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    // SAFETY: Everything lives until this is done, and `length` is the one of `path`. The process is closed once.
    let works = unsafe {
        GetWindowThreadProcessId(window, &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let works =
            QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut length);
        CloseHandle(process);
        works != 0
    };
    let path = works.then(|| String::from_utf16_lossy(&path[..length as usize]))?;
    path.rsplit('\\').next().map(str::to_string)
}
