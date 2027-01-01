//! How the commands reach the running `routd`: a local pipe that only the same user can open.

use crate::{answer::Answer, command::Result};
use interprocess::local_socket::{Listener, ListenerOptions, Name, Stream, prelude::*};
use serde::{Deserialize, Serialize};
use std::{
    env,
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    process::{Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

#[cfg(unix)]
use std::path::PathBuf;

/// Far more than any request needs.
const LONGEST_REQUEST: u64 = 1 << 20;
const START_TIME: Duration = Duration::from_secs(10);

#[derive(Serialize, Deserialize)]
pub struct Request {
    pub arguments: Vec<String>,
    /// Whether the answer has to be lines of `name=value`, for what can't read JSON.
    #[serde(default)]
    pub plain: bool,
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Starts `routd serve` if it isn't running.
pub fn ask(arguments: Vec<String>) -> Result<Answer> {
    let is_quit = arguments.first().is_some_and(|name| name == "quit");
    let stream = match connect() {
        Ok(stream) => stream,
        Err(_) if is_quit => return Ok(Answer::done()),
        Err(_) => start()?,
    };
    let mut answer = String::new();
    BufReader::new(request(stream, arguments)?)
        .read_line(&mut answer)
        .map_err(text)?;
    serde_json::from_str(&answer).map_err(|_| "routd stopped before it answered".to_string())
}

/// For an answer that goes on: prints each line, until `routd` stops or nobody reads them anymore.
pub fn print(arguments: Vec<String>) -> Result<Answer> {
    let stream = connect().or_else(|_| start())?;
    let mut lines = BufReader::new(request(stream, arguments)?);
    let mut output = std::io::stdout();
    let mut line = Vec::new();
    while lines
        .read_until(b'\n', &mut line)
        .is_ok_and(|count| count > 0)
    {
        if output
            .write_all(&line)
            .and_then(|()| output.flush())
            .is_err()
        {
            break;
        }
        line.clear();
    }
    Ok(Answer::done())
}

fn request(mut stream: Stream, arguments: Vec<String>) -> Result<Stream> {
    let request = Request {
        arguments: with_full_paths(arguments)?,
        plain: false,
    };
    let mut line = serde_json::to_string(&request).map_err(text)?;
    line.push('\n');
    stream.write_all(line.as_bytes()).map_err(text)?;
    Ok(stream)
}

/// The running `routd` was started in another folder.
fn with_full_paths(mut arguments: Vec<String>) -> Result<Vec<String>> {
    for index in 1..arguments.len() {
        if ["--image", "--in"].contains(&arguments[index - 1].as_str()) {
            arguments[index] = std::path::absolute(&arguments[index])
                .map_err(text)?
                .to_str()
                .ok_or("This file name can't be used")?
                .to_string();
        }
    }
    Ok(arguments)
}

fn start() -> Result<Stream> {
    let mut command = Command::new(env::current_exe().map_err(text)?);
    command
        .arg("serve")
        .stdin(Stdio::null())
        // It only prints something when it can't start.
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    detach(&mut command);
    let mut child = command.spawn().map_err(text)?;
    let start = Instant::now();
    loop {
        // It ends well when another one was started at the same time.
        if let Ok(Some(status)) = child.try_wait()
            && !status.success()
        {
            let mut output = String::new();
            if let Some(mut stdout) = child.stdout.take() {
                stdout.read_to_string(&mut output).map_err(text)?;
            }
            let error = output.trim().trim_start_matches("error=");
            return Err(format!("routd didn't start: {error}"));
        }
        match connect() {
            Ok(stream) => return Ok(stream),
            Err(error) if start.elapsed() > START_TIME => {
                return Err(format!("routd didn't start: {error}"));
            }
            Err(_) => sleep(Duration::from_millis(10)),
        }
    }
}

/// Keeps it running when the terminal or the script that started it closes.
#[cfg(unix)]
fn detach(command: &mut Command) {
    std::os::unix::process::CommandExt::process_group(command, 0);
}

#[cfg(windows)]
fn detach(command: &mut Command) {
    use std::{ffi::c_void, os::windows::io::AsRawHandle};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetHandleInformation(handle: *mut c_void, mask: u32, flags: u32) -> i32;
    }
    const HANDLE_FLAG_INHERIT: u32 = 1;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // Otherwise `serve` also gets the output of this command, and whoever reads that waits until `serve` stops.
    for handle in [
        std::io::stdin().as_raw_handle(),
        std::io::stdout().as_raw_handle(),
        std::io::stderr().as_raw_handle(),
    ] {
        // SAFETY: These handles stay open for as long as the program runs. A missing one only makes it fail.
        unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) };
    }
    std::os::windows::process::CommandExt::creation_flags(command, CREATE_NO_WINDOW);
}

fn connect() -> std::io::Result<Stream> {
    Stream::connect(name()?)
}

/// None when it's already running.
pub fn listen() -> Result<Option<Listener>> {
    if connect().is_ok() {
        return Ok(None);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, MetadataExt};
        let folder = folder();
        if !folder.exists() {
            std::fs::DirBuilder::new()
                .mode(0o700)
                .create(&folder)
                .map_err(text)?;
        }
        // Someone else could have made the folder, in order to listen in.
        let found = std::fs::symlink_metadata(&folder).map_err(text)?;
        let home = std::fs::metadata(env::var_os("HOME").ok_or("There is no home folder")?);
        if !found.is_dir() || found.uid() != home.map_err(text)?.uid() || found.mode() & 0o077 != 0
        {
            return Err(format!("{} isn't private", folder.display()));
        }
        // Left behind by one that crashed, since nothing answers.
        if let Err(error) = std::fs::remove_file(folder.join("pipe"))
            && error.kind() != ErrorKind::NotFound
        {
            return Err(text(error));
        }
    }
    let options = ListenerOptions::new().name(name().map_err(text)?);
    match only_for_this_user(options)?.create_sync() {
        Ok(listener) => Ok(Some(listener)),
        Err(error) if error.kind() == ErrorKind::AddrInUse => Ok(None),
        Err(error) => Err(text(error)),
    }
}

/// `ROUTD_FOLDER` is for tests, which must not talk to the real one.
#[cfg(unix)]
fn folder() -> PathBuf {
    env::var_os("ROUTD_FOLDER").map_or_else(|| env::temp_dir().join("routd"), PathBuf::from)
}

#[cfg(unix)]
fn name() -> std::io::Result<Name<'static>> {
    use interprocess::local_socket::GenericFilePath;
    folder().join("pipe").to_fs_name::<GenericFilePath>()
}

#[cfg(windows)]
fn name() -> std::io::Result<Name<'static>> {
    use interprocess::local_socket::GenericNamespaced;
    let user = env::var("USERNAME").unwrap_or_default();
    format!("routd-{user}").to_ns_name::<GenericNamespaced>()
}

/// The folder is private already.
#[cfg(unix)]
fn only_for_this_user(options: ListenerOptions<'_>) -> Result<ListenerOptions<'_>> {
    Ok(options)
}

/// Without this, Windows lets every user read from a pipe.
#[cfg(windows)]
fn only_for_this_user(options: ListenerOptions<'_>) -> Result<ListenerOptions<'_>> {
    use interprocess::os::windows::{
        local_socket::ListenerOptionsExt, security_descriptor::SecurityDescriptor,
    };
    let owner_only = SecurityDescriptor::deserialize(widestring::u16cstr!("D:P(A;;GA;;;OW)"));
    Ok(options.security_descriptor(owner_only.map_err(text)?))
}

pub fn read_request(stream: &mut Stream) -> Result<Request> {
    let mut line = String::new();
    BufReader::new(stream.take(LONGEST_REQUEST))
        .read_line(&mut line)
        .map_err(text)?;
    serde_json::from_str(&line).map_err(|_| "This request makes no sense".to_string())
}

pub fn send(stream: &mut Stream, answer: &Answer, plain: bool) -> Result<()> {
    let lines = if plain {
        answer.plain()
    } else {
        serde_json::to_string(answer).map_err(text)? + "\n"
    };
    stream.write_all(lines.as_bytes()).map_err(text)
}

/// Whether the command that asked was closed. It sends nothing more, so there is only something to read when
/// the pipe ends.
#[cfg(unix)]
pub fn is_closed(stream: &mut Stream) -> bool {
    if stream.set_nonblocking(true).is_err() {
        return true;
    }
    let read = stream.read(&mut [0]);
    let is_open = matches!(&read, Err(error) if error.kind() == ErrorKind::WouldBlock);
    stream.set_nonblocking(false).is_err() || !is_open
}

/// The same. Reading without blocking can't tell on Windows: a pipe with nothing in it gives the same error as one
/// that is closing. Looking into it only fails when the other end is closed.
#[cfg(windows)]
pub fn is_closed(stream: &mut Stream) -> bool {
    use std::{
        os::windows::io::{AsHandle, AsRawHandle},
        ptr::null_mut,
    };
    use windows_sys::Win32::System::Pipes::PeekNamedPipe;

    let Stream::NamedPipe(pipe) = stream;
    let handle = pipe.as_handle().as_raw_handle();
    // SAFETY: The handle is open for as long as the stream is borrowed, and nothing is written to the empty pointers.
    unsafe { PeekNamedPipe(handle, null_mut(), 0, null_mut(), null_mut(), null_mut()) == 0 }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use interprocess::local_socket::GenericNamespaced;

    #[test]
    fn notices_when_the_other_end_closes() {
        let name = || {
            format!("routd-test-{}", std::process::id())
                .to_ns_name::<GenericNamespaced>()
                .unwrap()
        };
        let options = only_for_this_user(ListenerOptions::new().name(name())).unwrap();
        let listener = options.create_sync().unwrap();
        let mut asker = Stream::connect(name()).unwrap();
        let mut stream = listener.accept().unwrap();
        asker.write_all(b"{\"arguments\":[\"status\"]}\n").unwrap();
        read_request(&mut stream).unwrap();
        for _ in 0..3 {
            assert!(!is_closed(&mut stream), "the other end still waits");
        }
        drop(asker);
        let start = Instant::now();
        while !is_closed(&mut stream) {
            assert!(start.elapsed() < START_TIME, "it didn't notice");
            sleep(Duration::from_millis(10));
        }
    }
}
