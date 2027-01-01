//! What a script needs from the system. Spaces only run on Windows. The tests use a stand-in
//! for AHK elsewhere.

pub use system::{ask_for_values, ask_to_exit, command, contain, folder, release};

#[cfg(windows)]
mod system {
    use crate::command::Result;
    use std::{
        env,
        mem::size_of,
        os::windows::{io::AsRawHandle, process::CommandExt},
        path::PathBuf,
        process::{Child, Command},
        ptr::null,
        sync::OnceLock,
    };
    use windows_sys::{
        Win32::{
            Foundation::{HWND, LPARAM},
            System::{
                JobObjects::{
                    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
                    JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                    JobObjectExtendedLimitInformation, SetInformationJobObject,
                },
                Threading::CREATE_NO_WINDOW,
            },
            UI::{
                Input::KeyboardAndMouse::{
                    INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP,
                    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_XUP,
                    MOUSEINPUT, SendInput,
                },
                WindowsAndMessaging::{
                    EnumWindows, GetClassNameW, GetWindowThreadProcessId, PostMessageW, WM_APP,
                    WM_CLOSE,
                },
            },
        },
        core::BOOL,
    };

    /// The AHK that comes with rout.
    pub fn command() -> Result<Command> {
        let file = env::current_exe()
            .map_err(|error| error.to_string())?
            .with_file_name("AutoHotkey64.exe");
        if !file.exists() {
            return Err("AutoHotkey64.exe is missing next to routd".to_string());
        }
        let mut command = Command::new(file);
        command.creation_flags(CREATE_NO_WINDOW);
        Ok(command)
    }

    /// Where the app puts the scripts.
    pub fn folder() -> Result<PathBuf> {
        let data = env::var_os("APPDATA").ok_or("There is no folder for app data")?;
        Ok(PathBuf::from(data)
            .join("com.joshcunninghum.rout")
            .join("scripts"))
    }

    /// Windows ends every script when `routd` is gone, however that happened. What a script opened stays.
    pub fn contain(child: &Child) -> Result<()> {
        // Zero when it couldn't be made.
        static JOB: OnceLock<usize> = OnceLock::new();
        let job = *JOB.get_or_init(|| {
            // SAFETY: The job is never closed, and the structure has the size that is passed.
            unsafe {
                let job = CreateJobObjectW(null(), null());
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags =
                    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
                let is_set = SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if is_set == 0 { 0 } else { job as usize }
            }
        });
        // SAFETY: The child's handle is open for as long as `child` is there.
        let is_in = job != 0
            && unsafe { AssignProcessToJobObject(job as _, child.as_raw_handle().cast()) } != 0;
        if is_in {
            Ok(())
        } else {
            let error = std::io::Error::last_os_error();
            Err(format!("Windows can't watch over the script: {error}"))
        }
    }

    /// AHK exits when its hidden main window is closed, and lets go of its keys. False when there is no window yet.
    pub fn ask_to_exit(pid: u32) -> bool {
        post(pid, WM_CLOSE)
    }

    /// The script answers with a line. The number is also in runtime/live.ahk.
    pub fn ask_for_values(pid: u32) -> bool {
        post(pid, WM_APP + 0x126F)
    }

    /// To the hidden main window of an AHK.
    fn post(pid: u32, message: u32) -> bool {
        struct Search {
            pid: u32,
            message: u32,
            found: bool,
        }
        unsafe extern "system" fn look(window: HWND, search: LPARAM) -> BOOL {
            // SAFETY: Only called below, while `search` is there. The buffer is as long as it says.
            unsafe {
                let search = &mut *(search as *mut Search);
                let mut pid = 0;
                GetWindowThreadProcessId(window, &mut pid);
                let mut name = [0; 32];
                let length = GetClassNameW(window, name.as_mut_ptr(), name.len() as i32);
                let name = String::from_utf16_lossy(&name[..length.max(0) as usize]);
                if pid == search.pid && name == "AutoHotkey" {
                    search.found = PostMessageW(window, search.message, 0, 0) != 0;
                    return 0;
                }
                1
            }
        }
        let mut search = Search {
            pid,
            message,
            found: false,
        };
        // SAFETY: `look` is only called until this returns.
        unsafe { EnumWindows(Some(look), (&raw mut search) as LPARAM) };
        search.found
    }

    fn button(flags: u32, data: u32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: data,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn key(number: u16) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: number,
                    wScan: 0,
                    dwFlags: KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    /// Lets go of keys and buttons that a script held when it was ended.
    pub fn release(held: &[u16]) {
        let up = held.iter().map(|&number| match number {
            1 => button(MOUSEEVENTF_LEFTUP, 0),
            2 => button(MOUSEEVENTF_RIGHTUP, 0),
            4 => button(MOUSEEVENTF_MIDDLEUP, 0),
            5 => button(MOUSEEVENTF_XUP, 1),
            6 => button(MOUSEEVENTF_XUP, 2),
            _ => key(number),
        });
        let inputs: Vec<INPUT> = up.collect();
        if !inputs.is_empty() {
            let size = size_of::<INPUT>() as i32;
            // SAFETY: The list is as long as it says.
            unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), size) };
        }
    }
}

#[cfg(not(any(windows, test)))]
mod system {
    use crate::command::Result;
    use std::{
        path::PathBuf,
        process::{Child, Command},
    };

    fn only_on_windows<T>() -> Result<T> {
        Err("Spaces only run on Windows".to_string())
    }

    pub fn command() -> Result<Command> {
        only_on_windows()
    }

    pub fn folder() -> Result<PathBuf> {
        only_on_windows()
    }

    pub fn contain(_: &Child) -> Result<()> {
        only_on_windows()
    }

    pub fn ask_to_exit(_: u32) -> bool {
        false
    }

    pub fn ask_for_values(_: u32) -> bool {
        false
    }

    pub fn release(_: &[u16]) {}
}

/// A shell script takes the place of AHK. It loads a script that doesn't have `broken` in it, and then runs it
/// in the shell.
#[cfg(all(not(windows), test))]
mod system {
    use crate::command::Result;
    use std::{
        fs,
        io::Write,
        path::PathBuf,
        process::{Child, Command},
        sync::OnceLock,
    };

    const AHK: &str = r#"
if [ "$2" = /Validate ]; then
  grep -q broken "$3" || exit 0
  echo "$3 (7) : ==> This is broken" >&2
  exit 2
fi
exec sh "$2"
"#;

    pub fn command() -> Result<Command> {
        let mut command = Command::new("sh");
        command.args(["-c", AHK, "ahk"]);
        Ok(command)
    }

    /// One for all tests, so they have to use different names.
    pub fn folder() -> Result<PathBuf> {
        static FOLDER: OnceLock<PathBuf> = OnceLock::new();
        let folder = FOLDER.get_or_init(|| {
            let folder = std::env::temp_dir().join(format!("routd-spaces-{}", std::process::id()));
            fs::create_dir_all(&folder).unwrap();
            folder
        });
        Ok(folder.clone())
    }

    pub fn contain(_: &Child) -> Result<()> {
        Ok(())
    }

    pub fn ask_to_exit(pid: u32) -> bool {
        signal("-TERM", pid)
    }

    pub fn ask_for_values(pid: u32) -> bool {
        signal("-USR1", pid)
    }

    fn signal(name: &str, pid: u32) -> bool {
        let sent = Command::new("kill").args([name, &pid.to_string()]).status();
        sent.is_ok_and(|status| status.success())
    }

    /// Only written down.
    pub fn release(held: &[u16]) {
        if !held.is_empty() {
            let file = folder().unwrap().join("released");
            let mut file = fs::File::options()
                .create(true)
                .append(true)
                .open(file)
                .unwrap();
            writeln!(file, "{held:?}").unwrap();
        }
    }
}
