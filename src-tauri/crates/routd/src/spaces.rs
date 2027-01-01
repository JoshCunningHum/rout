//! Runs the spaces that are turned on: one script for each, as a child process. See docs/design/running.md.
//!
//! A script says how it's doing in lines on its standard output: `ready MODIFIERS KEY` with the panic key,
//! `held 160,65` with what it holds down, `error TEXT` when a flow ends by a mistake, `log`, `more` and `look` for log.rs, `values JSON` when it was
//! asked for them, and `panic`.

use crate::{command::Result, log::Logs, process};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Child, ExitStatus, Stdio},
    sync::{
        Arc, Condvar, Mutex, MutexGuard, PoisonError,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

const START_TIME: Duration = Duration::from_secs(15);
/// After this, it's ended by force.
const EXIT_TIME: Duration = Duration::from_millis(1500);
/// For its values. A script is only slow to answer while it does something else.
const ANSWER_TIME: Duration = Duration::from_secs(1);
const LOOK_AGAIN: Duration = Duration::from_millis(50);

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Starting,
    Running,
    Failed,
    Suspended,
}

/// Why a script ends. Without a reason, it crashed.
enum End {
    Stopped,
    Suspended,
    /// Another one takes its place.
    Replaced,
    Failed(String),
}

struct Run {
    number: u64,
    process: Arc<Mutex<Child>>,
    pid: u32,
    /// Windows' numbers for the keys and buttons.
    held: Vec<u16>,
    /// Whoever asked for the values of its variables. Those aren't kept.
    asking: Vec<Sender<String>>,
    end: Option<End>,
}

struct Space {
    /// Of the script that runs, or that ran last.
    version: String,
    state: State,
    error: Option<String>,
    /// How many flows ended by one.
    mistakes: u32,
    run: Option<Run>,
}

/// Windows' numbers for Ctrl and so on, and for the key.
type Hotkey = (u32, u32);

#[derive(Default)]
struct Inner {
    /// The panic key was pressed.
    is_suspended: bool,
    is_closing: bool,
    panic_key: Option<Hotkey>,
    spaces: BTreeMap<String, Space>,
    runs: u64,
    revision: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Status {
    pub suspended: bool,
    pub spaces: Vec<SpaceStatus>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SpaceStatus {
    pub id: String,
    pub version: String,
    pub state: State,
    pub error: Option<String>,
    pub mistakes: u32,
}

#[derive(Default)]
pub struct Spaces {
    /// These stay when a space stops.
    pub logs: Logs,
    inner: Mutex<Inner>,
    changed: Condvar,
    /// Only one space is started or stopped at a time. The panic key doesn't wait for it.
    work: Mutex<()>,
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// A thread that crashed doesn't keep the others from stopping their scripts.
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Only a name that can't point at another folder.
fn check_name(name: &str) -> Result<()> {
    let is_name = (1..=64).contains(&name.len())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    if is_name {
        Ok(())
    } else {
        Err(format!("{name} isn't the name of a space or version"))
    }
}

impl Spaces {
    /// Starts a script, or puts it in the place of the one that is running. That one stays when the new one
    /// doesn't load.
    pub fn run(self: &Arc<Self>, id: &str, version: &str) -> Result<()> {
        check_name(id)?;
        check_name(version)?;
        let _work = locked(&self.work);
        let checked = script_of(id, version).and_then(|script| validate(&script).map(|()| script));
        let script = match checked {
            Ok(script) => script,
            Err(error) => {
                self.logs.say(id, "error", &error);
                let mut inner = locked(&self.inner);
                if inner.spaces.get(id).is_none_or(|space| space.run.is_none()) {
                    let space = Space::new(version, State::Failed, Some(error.clone()));
                    inner.spaces.insert(id.to_string(), space);
                    self.tell(&mut inner);
                }
                return Err(error);
            }
        };
        self.halt(id, End::Replaced);
        self.launch(id, version, &script)?;
        remove_others(&script);
        Ok(())
    }

    pub fn stop(&self, id: &str) {
        let _work = locked(&self.work);
        self.halt(id, End::Stopped);
    }

    /// What the panic key does.
    pub fn suspend(self: &Arc<Self>) {
        self.suspend_all(&mut locked(&self.inner));
    }

    fn suspend_all(self: &Arc<Self>, inner: &mut Inner) {
        inner.is_suspended = true;
        for (id, space) in &mut inner.spaces {
            let Some(run) = &mut space.run else { continue };
            if run.end.is_none() {
                run.end = Some(End::Suspended);
            }
            let (spaces, id) = (Arc::clone(self), id.clone());
            thread::spawn(move || spaces.finish(&id));
        }
        self.tell(inner);
    }

    /// Starts everything again that the panic key stopped.
    pub fn resume(self: &Arc<Self>) -> Result<()> {
        let _work = locked(&self.work);
        let stopped: Vec<(String, String)> = {
            let mut inner = locked(&self.inner);
            inner.is_suspended = false;
            self.tell(&mut inner);
            let is_stopped = |space: &Space| match &space.run {
                // Still on its way out.
                Some(run) => matches!(run.end, Some(End::Suspended)),
                None => space.state == State::Suspended,
            };
            let spaces = inner.spaces.iter().filter(|(_, space)| is_stopped(space));
            spaces
                .map(|(id, space)| (id.clone(), space.version.clone()))
                .collect()
        };
        let mut result = Ok(());
        for (id, version) in stopped {
            self.finish(&id);
            let started =
                script_of(&id, &version).and_then(|script| self.launch(&id, &version, &script));
            result = result.and(started);
        }
        result
    }

    /// Stops everything, for good.
    pub fn close(&self) {
        let ids: Vec<String> = {
            let mut inner = locked(&self.inner);
            inner.is_closing = true;
            inner.spaces.keys().cloned().collect()
        };
        thread::scope(|scope| {
            for id in &ids {
                scope.spawn(|| self.halt(id, End::Stopped));
            }
        });
    }

    /// What the variables of a running space have right now, as JSON.
    pub fn values(&self, id: &str) -> Result<String> {
        let (pid, answer) = {
            let mut inner = locked(&self.inner);
            let space = inner.spaces.get_mut(id);
            let run = space
                .filter(|space| space.state == State::Running)
                .and_then(|space| space.run.as_mut())
                .ok_or("The space isn't running")?;
            let (sender, answer) = channel();
            run.asking.push(sender);
            (run.pid, answer)
        };
        if !process::ask_for_values(pid) {
            return Err("The space can't be asked for its values".to_string());
        }
        answer
            .recv_timeout(ANSWER_TIME)
            .map_err(|_| "The space didn't say its values in time".to_string())
    }

    /// Whether there is something that `routd` has to stay for.
    pub fn is_busy(&self) -> bool {
        locked(&self.inner)
            .spaces
            .values()
            .any(|space| space.run.is_some() || space.state == State::Suspended)
    }

    pub fn status(&self) -> Status {
        status_of(&locked(&self.inner))
    }

    /// The next status after `revision`, or nothing when it stays the same for `time`.
    pub fn next_status(&self, revision: &mut Option<u64>, time: Duration) -> Option<Status> {
        let (inner, _) = self
            .changed
            .wait_timeout_while(locked(&self.inner), time, |inner| {
                *revision == Some(inner.revision)
            })
            .unwrap_or_else(PoisonError::into_inner);
        if *revision == Some(inner.revision) {
            return None;
        }
        *revision = Some(inner.revision);
        Some(status_of(&inner))
    }

    #[cfg(windows)]
    pub fn panic_key(&self) -> Option<Hotkey> {
        locked(&self.inner).panic_key
    }

    fn tell(&self, inner: &mut Inner) {
        if inner.spaces.is_empty() {
            inner.is_suspended = false;
        }
        inner.revision += 1;
        self.changed.notify_all();
    }

    fn launch(self: &Arc<Self>, id: &str, version: &str, script: &Path) -> Result<()> {
        let number = {
            let mut inner = locked(&self.inner);
            if inner.is_closing {
                return Err("routd is stopping".to_string());
            }
            if inner.is_suspended {
                let space = Space::new(version, State::Suspended, None);
                inner.spaces.insert(id.to_string(), space);
                self.tell(&mut inner);
                return Ok(());
            }
            let mut space = Space::new(version, State::Starting, None);
            // Started while nothing else can change, so the panic key never misses one.
            let started = start(script).map(|mut child| {
                inner.runs += 1;
                let (number, pid) = (inner.runs, child.id());
                let output = lines_of(child.stdout.take());
                let errors = lines_of(child.stderr.take());
                let process = Arc::new(Mutex::new(child));
                space.run = Some(Run {
                    number,
                    process: Arc::clone(&process),
                    pid,
                    held: Vec::new(),
                    asking: Vec::new(),
                    end: None,
                });
                let (spaces, id) = (Arc::clone(self), id.to_string());
                thread::spawn(move || spaces.follow(&id, number, &process, &output, &errors));
                number
            });
            if let Err(error) = &started {
                space.state = State::Failed;
                space.error = Some(error.clone());
                self.logs.say(id, "error", error);
            }
            inner.spaces.insert(id.to_string(), space);
            self.tell(&mut inner);
            started?
        };

        let is_starting = |inner: &mut Inner| {
            inner.spaces.get(id).is_some_and(|space| {
                let is_same = space.run.as_ref().is_some_and(|run| run.number == number);
                is_same && space.state == State::Starting
            })
        };
        let (inner, waited) = self
            .changed
            .wait_timeout_while(locked(&self.inner), START_TIME, is_starting)
            .unwrap_or_else(PoisonError::into_inner);
        if waited.timed_out() {
            drop(inner);
            let error = "It took too long to start".to_string();
            self.halt(id, End::Failed(error.clone()));
            return Err(error);
        }
        match inner.spaces.get(id) {
            Some(space) if space.state == State::Failed => {
                Err(space.error.clone().unwrap_or_default())
            }
            _ => Ok(()),
        }
    }

    /// Ends the script of a space, and only comes back when it's gone.
    fn halt(&self, id: &str, end: End) {
        {
            let mut inner = locked(&self.inner);
            let Some(space) = inner.spaces.get_mut(id) else {
                return;
            };
            if let Some(run) = &mut space.run {
                run.end = Some(end);
            } else {
                if matches!(end, End::Stopped) {
                    inner.spaces.remove(id);
                    self.tell(&mut inner);
                }
                return;
            }
        }
        self.finish(id);
    }

    /// Waits until a script that has to end is gone. Asks first, so it can let go of its keys.
    fn finish(&self, id: &str) {
        let (number, pid, process) = {
            let inner = locked(&self.inner);
            let Some(run) = inner.spaces.get(id).and_then(|space| space.run.as_ref()) else {
                return;
            };
            (run.number, run.pid, Arc::clone(&run.process))
        };
        let start = Instant::now();
        let mut was_asked = false;
        while start.elapsed() < EXIT_TIME {
            // One that has just started can't be asked yet.
            was_asked = was_asked || process::ask_to_exit(pid);
            if self.is_gone(id, number, LOOK_AGAIN) {
                return;
            }
        }
        let _ = locked(&process).kill();
        self.is_gone(id, number, Duration::from_secs(5));
    }

    fn is_gone(&self, id: &str, number: u64, time: Duration) -> bool {
        let is_there = |inner: &mut Inner| {
            let run = inner.spaces.get(id).and_then(|space| space.run.as_ref());
            run.is_some_and(|run| run.number == number)
        };
        let waited = self
            .changed
            .wait_timeout_while(locked(&self.inner), time, is_there)
            .unwrap_or_else(PoisonError::into_inner);
        !waited.1.timed_out()
    }

    /// Listens to a script until it ends.
    fn follow(
        self: &Arc<Self>,
        id: &str,
        number: u64,
        process: &Mutex<Child>,
        output: &Receiver<String>,
        errors: &Receiver<String>,
    ) {
        let status = loop {
            match output.recv_timeout(LOOK_AGAIN) {
                Ok(line) => {
                    self.hear(id, number, &line);
                    continue;
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => thread::sleep(LOOK_AGAIN),
            }
            if let Ok(Some(status)) = locked(process).try_wait() {
                break status;
            }
        };
        // The last lines can still be on their way. A program it started could keep the output open for longer.
        while let Ok(line) = output.recv_timeout(LOOK_AGAIN) {
            self.hear(id, number, &line);
        }
        self.ended(id, number, status, &rest_of(errors));
    }

    fn hear(self: &Arc<Self>, id: &str, number: u64, line: &str) {
        // By far the most lines, and nobody has to wait for them.
        if let Some(rest) = line.strip_prefix("log ") {
            return self.logs.hear(id, rest);
        }
        if let Some(rest) = line.strip_prefix("more ") {
            return self.logs.hear_details(id, rest);
        }
        if let Some(rest) = line.strip_prefix("look ") {
            return self.logs.hear_look(id, rest);
        }
        if line == "clear" {
            return self.logs.clear(id);
        }
        let mut inner = locked(&self.inner);
        let inner = &mut *inner;
        let Some(space) = inner.spaces.get_mut(id) else {
            return;
        };
        let Some(run) = space.run.as_mut().filter(|run| run.number == number) else {
            return;
        };
        let (name, rest) = line.split_once(' ').unwrap_or((line, ""));
        match name {
            "ready" => {
                inner.panic_key = rest.split_once(' ').and_then(|(modifiers, key)| {
                    Some((modifiers.parse().ok()?, key.parse().ok()?))
                });
                if run.end.is_none() {
                    space.state = State::Running;
                    self.logs.say(id, "info", "Running");
                }
            }
            "held" => {
                run.held = rest.split(',').filter_map(|key| key.parse().ok()).collect();
                return;
            }
            "values" => {
                for asking in run.asking.drain(..) {
                    let _ = asking.send(rest.to_string());
                }
                return;
            }
            "error" => {
                space.error = Some(rest.to_string());
                space.mistakes += 1;
            }
            "panic" => {
                self.suspend_all(inner);
                return;
            }
            // A script node can print something too.
            _ => return,
        }
        self.tell(inner);
    }

    fn ended(&self, id: &str, number: u64, status: ExitStatus, problems: &[String]) {
        let mut inner = locked(&self.inner);
        let Some(space) = inner.spaces.get_mut(id) else {
            return;
        };
        let Some(run) = space.run.take_if(|run| run.number == number) else {
            return;
        };
        // Only what it couldn't let go of itself.
        process::release(&run.held);
        match run.end {
            Some(End::Stopped) => {
                self.logs.say(id, "info", "Stopped");
                inner.spaces.remove(id);
            }
            Some(End::Suspended) => {
                self.logs.say(id, "warning", "Stopped by the panic key");
                space.state = State::Suspended;
            }
            Some(End::Replaced) => {
                self.logs.say(id, "info", "Restarting");
                space.state = State::Starting;
            }
            end => {
                let error = match end {
                    Some(End::Failed(error)) => error,
                    _ => problem_in(problems).unwrap_or_else(|| match status.code() {
                        Some(code) => format!("It stopped by itself with code {code}"),
                        None => "It stopped by itself".to_string(),
                    }),
                };
                self.logs.say(id, "error", &error);
                space.fail(error);
            }
        }
        self.tell(&mut inner);
    }
}

impl Space {
    fn new(version: &str, state: State, error: Option<String>) -> Self {
        Self {
            version: version.to_string(),
            state,
            error,
            mistakes: 0,
            run: None,
        }
    }

    fn fail(&mut self, error: String) {
        self.state = State::Failed;
        self.error = Some(error);
    }
}

fn status_of(inner: &Inner) -> Status {
    let spaces = inner.spaces.iter().map(|(id, space)| SpaceStatus {
        id: id.clone(),
        version: space.version.clone(),
        state: space.state,
        error: space.error.clone(),
        mistakes: space.mistakes,
    });
    Status {
        suspended: inner.is_suspended,
        spaces: spaces.collect(),
    }
}

fn script_of(id: &str, version: &str) -> Result<PathBuf> {
    let script = process::folder()?.join(id).join(version).join("space.ahk");
    if script.is_file() {
        Ok(script)
    } else {
        Err("The script of this space is missing".to_string())
    }
}

/// Deletes the scripts of other versions, which nothing runs anymore.
fn remove_others(script: &Path) {
    let Some(current) = script.parent() else {
        return;
    };
    let Some(Ok(folders)) = current.parent().map(fs::read_dir) else {
        return;
    };
    for folder in folders.flatten() {
        let name = folder.file_name();
        let is_version = name.to_str().is_some_and(|name| check_name(name).is_ok());
        let is_folder = folder.file_type().is_ok_and(|kind| kind.is_dir());
        if is_version && is_folder && folder.path() != current {
            // One that stays is only in the way. The next start tries again.
            let _ = fs::remove_dir_all(folder.path());
        }
    }
}

/// Loads a script without running it, for mistakes that would keep it from starting.
fn validate(script: &Path) -> Result<()> {
    let mut child = process::command()?
        .args(["/ErrorStdOut=UTF-8", "/Validate"])
        .arg(script)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(text)?;
    let errors = lines_of(child.stderr.take());
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(text)? {
            break status;
        }
        if start.elapsed() > START_TIME {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Checking the script took too long".to_string());
        }
        thread::sleep(Duration::from_millis(10));
    };
    if status.success() {
        return Ok(());
    }
    Err(problem_in(&rest_of(&errors)).unwrap_or("The script doesn't load".to_string()))
}

/// AHK writes `C:\folder\space.ahk (12) : ==> Missing "}"`, and sometimes more about it on the next line.
fn problem_in(lines: &[String]) -> Option<String> {
    let first = lines.iter().find(|line| !line.trim().is_empty())?;
    let Some((place, problem)) = first.split_once("==>") else {
        return Some(first.trim().to_string());
    };
    let number = place
        .rsplit_once('(')
        .and_then(|(_, rest)| rest.split_once(')'))
        .map(|(number, _)| format!(" (line {number})"));
    Some(format!("{}{}", problem.trim(), number.unwrap_or_default()))
}

fn start(script: &Path) -> Result<Child> {
    let mut command = process::command()?;
    command
        .arg("/ErrorStdOut=UTF-8")
        .arg(script)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().map_err(text)?;
    if let Err(error) = process::contain(&child) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok(child)
}

/// Read by a thread of its own, so a script never waits until someone listens.
fn lines_of(output: Option<impl Read + Send + 'static>) -> Receiver<String> {
    let (lines, received) = channel();
    if let Some(output) = output {
        thread::spawn(move || {
            let mut output = BufReader::new(output);
            let mut line = Vec::new();
            while output
                .read_until(b'\n', &mut line)
                .is_ok_and(|count| count > 0)
            {
                let text = String::from_utf8_lossy(&line).trim_end().to_string();
                if lines.send(text).is_err() {
                    return;
                }
                line.clear();
            }
        });
    }
    received
}

fn rest_of(lines: &Receiver<String>) -> Vec<String> {
    let mut rest = Vec::new();
    while let Ok(line) = lines.recv_timeout(LOOK_AGAIN) {
        rest.push(line);
    }
    rest
}

#[cfg(test)]
mod tests;
