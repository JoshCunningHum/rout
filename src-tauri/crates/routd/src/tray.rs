//! The one icon for everything that runs, and the second press of the panic key. The icon is only there while
//! there are spaces.

use crate::spaces::{Spaces, State, Status};
use std::{
    cell::RefCell,
    env,
    mem::size_of,
    path::{Path, PathBuf},
    process::Command,
    ptr::{null, null_mut},
    sync::Arc,
    thread,
    time::Duration,
};
use windows_sys::{
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::Threading::{
            OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
            QueryFullProcessImageNameW,
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey,
            },
            Shell::{
                NIF_ICON, NIF_INFO, NIF_MESSAGE, NIF_TIP, NIIF_NONE, NIIF_WARNING, NIM_ADD,
                NIM_DELETE, NIM_MODIFY, NOTIFYICONDATAW, Shell_NotifyIconW,
            },
            WindowsAndMessaging::{
                AppendMenuW, CreateIconFromResourceEx, CreatePopupMenu, CreateWindowExW,
                DefWindowProcW, DestroyMenu, DispatchMessageW, EnumWindows, GetCursorPos,
                GetMessageW, GetWindowTextW, GetWindowThreadProcessId, HICON, IsIconic, KillTimer,
                LR_DEFAULTCOLOR, MF_SEPARATOR, MF_STRING, MSG, PostMessageW, RegisterClassW,
                RegisterWindowMessageW, SW_RESTORE, SetForegroundWindow, SetTimer, ShowWindow,
                TPM_NONOTIFY, TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenu, TranslateMessage,
                WM_APP, WM_HOTKEY, WM_LBUTTONUP, WM_RBUTTONUP, WM_TIMER, WNDCLASSW,
            },
        },
    },
    core::BOOL,
};

const FROM_ICON: u32 = WM_APP + 1;
const CHANGED: u32 = WM_APP + 2;
const PANIC_KEY: i32 = 1;
const KEY_TIMER: usize = 1;

const OPEN: usize = 1;
const SUSPEND: usize = 2;
const RESUME: usize = 3;
const QUIT: usize = 4;

static ICON: &[u8] = include_bytes!("../../../icons/32x32.png");

struct Tray {
    spaces: Arc<Spaces>,
    quit: Box<dyn Fn()>,
    icon: HICON,
    is_shown: bool,
    has_key: bool,
    last: Status,
    /// Explorer sends this when it starts again, without any icons.
    taskbar_created: u32,
}

thread_local! {
    static TRAY: RefCell<Option<Tray>> = const { RefCell::new(None) };
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// Cut off where it doesn't fit. The last place stays 0.
fn fill(target: &mut [u16], text: &str) {
    let room = target.len() - 1;
    for (place, letter) in target[..room].iter_mut().zip(text.encode_utf16()) {
        *place = letter;
    }
}

/// `quit` has to stop everything and end the program.
pub fn start(spaces: &Arc<Spaces>, quit: impl Fn() + Send + 'static) {
    let spaces = Arc::clone(spaces);
    thread::spawn(move || run(&spaces, Box::new(quit)));
}

fn run(spaces: &Arc<Spaces>, quit: Box<dyn Fn()>) {
    let (class, created) = (wide("routd"), wide("TaskbarCreated"));
    let settings = WNDCLASSW {
        lpfnWndProc: Some(handle),
        lpszClassName: class.as_ptr(),
        ..Default::default()
    };
    // SAFETY: The names are there until the end of the function, and the picture is as long as it says.
    let (window, icon, taskbar_created) = unsafe {
        RegisterClassW(&settings);
        let (name, none) = (class.as_ptr(), null_mut());
        (
            CreateWindowExW(
                0,
                name,
                name,
                0,
                0,
                0,
                0,
                0,
                none,
                null_mut(),
                null_mut(),
                null(),
            ),
            CreateIconFromResourceEx(
                ICON.as_ptr(),
                ICON.len() as u32,
                1,
                0x0003_0000,
                0,
                0,
                LR_DEFAULTCOLOR,
            ),
            RegisterWindowMessageW(created.as_ptr()),
        )
    };
    // Everything else works without it.
    if window.is_null() {
        return;
    }
    TRAY.set(Some(Tray {
        spaces: Arc::clone(spaces),
        quit,
        icon,
        is_shown: false,
        has_key: false,
        last: Status {
            suspended: false,
            spaces: Vec::new(),
        },
        taskbar_created,
    }));

    let (target, spaces) = (window as usize, Arc::clone(spaces));
    thread::spawn(move || {
        let mut revision = None;
        loop {
            let status = spaces.next_status(&mut revision, Duration::from_secs(60));
            if status.is_some() {
                // SAFETY: A message to a window that is gone only fails.
                unsafe { PostMessageW(target as HWND, CHANGED, 0, 0) };
            }
        }
    });

    let mut message = MSG::default();
    // SAFETY: The window belongs to this thread.
    unsafe {
        while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
}

/// Windows can call `handle` while it's still busy with the call before. Then there is nothing to do.
fn with_tray<T>(run: impl FnOnce(&mut Tray) -> T) -> Option<T> {
    TRAY.with(|tray| tray.try_borrow_mut().ok()?.as_mut().map(run))
}

unsafe extern "system" fn handle(
    window: HWND,
    message: u32,
    wide: WPARAM,
    long: LPARAM,
) -> LRESULT {
    match message {
        CHANGED => {
            with_tray(|tray| tray.update(window));
        }
        FROM_ICON if long as u32 == WM_LBUTTONUP => open_app(),
        FROM_ICON if long as u32 == WM_RBUTTONUP => show_menu(window),
        WM_TIMER if wide == KEY_TIMER => {
            with_tray(|tray| tray.listen(window));
        }
        WM_HOTKEY => {
            with_tray(|tray| resume(&tray.spaces));
        }
        _ => {
            let is_new_taskbar = with_tray(|tray| {
                let is_new = message == tray.taskbar_created;
                if is_new {
                    tray.is_shown = false;
                    tray.update(window);
                }
                is_new
            });
            if is_new_taskbar != Some(true) {
                // SAFETY: These are what this was called with.
                return unsafe { DefWindowProcW(window, message, wide, long) };
            }
        }
    }
    0
}

/// Starting takes a while, and the icon has to keep working.
fn resume(spaces: &Arc<Spaces>) {
    let spaces = Arc::clone(spaces);
    thread::spawn(move || spaces.resume());
}

impl Tray {
    fn update(&mut self, window: HWND) {
        let status = self.spaces.status();
        self.show(window, &status);
        // SAFETY: The window belongs to this thread.
        unsafe {
            if status.suspended && !self.has_key {
                SetTimer(window, KEY_TIMER, 50, None);
            } else if !status.suspended {
                KillTimer(window, KEY_TIMER);
                if self.has_key {
                    UnregisterHotKey(window, PANIC_KEY);
                }
                self.has_key = false;
            }
        }
        self.last = status;
    }

    fn show(&mut self, window: HWND, status: &Status) {
        let is_wanted = !status.spaces.is_empty();
        let mut data = NOTIFYICONDATAW {
            cbSize: size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: window,
            uID: 1,
            uFlags: NIF_ICON | NIF_MESSAGE | NIF_TIP,
            uCallbackMessage: FROM_ICON,
            hIcon: self.icon,
            ..Default::default()
        };
        fill(&mut data.szTip, &tip(status));
        if let Some(News {
            title,
            text,
            is_problem,
        }) = news(&self.last, status)
        {
            data.uFlags |= NIF_INFO;
            data.dwInfoFlags = if is_problem { NIIF_WARNING } else { NIIF_NONE };
            fill(&mut data.szInfoTitle, title);
            fill(&mut data.szInfo, &text);
        }
        let action = match (self.is_shown, is_wanted) {
            (false, true) => NIM_ADD,
            (true, true) => NIM_MODIFY,
            (true, false) => NIM_DELETE,
            (false, false) => return,
        };
        // SAFETY: The structure has the size that it says.
        let is_done = unsafe { Shell_NotifyIconW(action, &data) } != 0;
        // Explorer may not be there yet. Then it tells when it is.
        self.is_shown = is_wanted && (is_done || self.is_shown);
    }

    /// Only once the panic key was let go of, since holding it would count as the second press.
    fn listen(&mut self, window: HWND) {
        let Some((modifiers, key)) = self.spaces.panic_key() else {
            return;
        };
        // SAFETY: The window belongs to this thread.
        unsafe {
            if GetAsyncKeyState(key as i32) < 0 {
                return;
            }
            KillTimer(window, KEY_TIMER);
            self.has_key = RegisterHotKey(window, PANIC_KEY, modifiers | MOD_NOREPEAT, key) != 0;
        }
    }
}

fn tip(status: &Status) -> String {
    if status.suspended {
        return "rout: everything is stopped".to_string();
    }
    let count = |states: &[State]| {
        let spaces = status.spaces.iter();
        spaces.filter(|space| states.contains(&space.state)).count()
    };
    let running = count(&[State::Starting, State::Running]);
    let spaces = if running == 1 { "space" } else { "spaces" };
    match count(&[State::Failed]) {
        0 => format!("rout: {running} {spaces} running"),
        failed => format!("rout: {running} {spaces} running, {failed} stopped by a mistake"),
    }
}

struct News {
    title: &'static str,
    text: String,
    is_problem: bool,
}

/// What to say since the last time. Scripts have no icon, so they can't say it themselves.
fn news(last: &Status, now: &Status) -> Option<News> {
    if now.suspended && !last.suspended {
        return Some(News {
            title: "Everything is stopped",
            text: "Press the panic key again to go on.".to_string(),
            is_problem: false,
        });
    }
    now.spaces.iter().find_map(|space| {
        let before = last.spaces.iter().find(|before| before.id == space.id);
        let had_failed = before.is_some_and(|before| before.state == State::Failed);
        let mistakes = before.map_or(0, |before| before.mistakes);
        let title = if space.state == State::Failed && !had_failed {
            "A space stopped"
        } else if space.mistakes > mistakes {
            "A flow stopped"
        } else {
            return None;
        };
        Some(News {
            title,
            text: space.error.clone()?,
            is_problem: true,
        })
    })
}

fn show_menu(window: HWND) {
    let Some((spaces, is_suspended)) =
        with_tray(|tray| (Arc::clone(&tray.spaces), tray.last.suspended))
    else {
        return;
    };
    let toggle = if is_suspended {
        (RESUME, "Resume")
    } else {
        (SUSPEND, "Stop everything")
    };
    // SAFETY: The texts are there during each call, and the menu is destroyed after it was used.
    let chosen = unsafe {
        let menu = CreatePopupMenu();
        for (id, label) in [(OPEN, "Open rout"), toggle] {
            AppendMenuW(menu, MF_STRING, id, wide(label).as_ptr());
        }
        AppendMenuW(menu, MF_SEPARATOR, 0, null());
        AppendMenuW(menu, MF_STRING, QUIT, wide("Quit").as_ptr());
        let mut mouse = POINT::default();
        GetCursorPos(&mut mouse);
        // Otherwise the menu stays when something else is clicked.
        SetForegroundWindow(window);
        let flags = TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON;
        let chosen = TrackPopupMenu(menu, flags, mouse.x, mouse.y, 0, window, null());
        DestroyMenu(menu);
        chosen as usize
    };
    match chosen {
        OPEN => open_app(),
        SUSPEND => spaces.suspend(),
        RESUME => resume(&spaces),
        QUIT => {
            with_tray(|tray| (tray.quit)());
        }
        _ => {}
    }
}

fn program_of(window: HWND) -> Option<PathBuf> {
    // SAFETY: The buffer is as long as it says, and the handle is closed again.
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let mut name = vec![0; 1024];
        let mut length = name.len() as u32;
        let is_read =
            QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, name.as_mut_ptr(), &mut length);
        CloseHandle(process);
        (is_read != 0).then(|| String::from_utf16_lossy(&name[..length as usize]).into())
    }
}

/// Shows its window, or starts it.
fn open_app() {
    struct Search<'a> {
        program: &'a Path,
        window: HWND,
    }
    unsafe extern "system" fn look(window: HWND, search: LPARAM) -> BOOL {
        // SAFETY: Only called below, while `search` is there. The buffer is as long as it says.
        unsafe {
            let search = &mut *(search as *mut Search);
            let mut title = [0; 16];
            let length = GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32);
            let title = String::from_utf16_lossy(&title[..length.max(0) as usize]);
            if title == "rout" && program_of(window).as_deref() == Some(search.program) {
                search.window = window;
                return 0;
            }
            1
        }
    }
    let Ok(program) = env::current_exe().map(|file| file.with_file_name("rout.exe")) else {
        return;
    };
    let mut search = Search {
        program: &program,
        window: null_mut(),
    };
    // SAFETY: `look` is only called until this returns.
    unsafe {
        EnumWindows(Some(look), (&raw mut search) as LPARAM);
        if !search.window.is_null() {
            if IsIconic(search.window) != 0 {
                ShowWindow(search.window, SW_RESTORE);
            }
            SetForegroundWindow(search.window);
            return;
        }
    }
    let _ = Command::new(&program).spawn();
}
