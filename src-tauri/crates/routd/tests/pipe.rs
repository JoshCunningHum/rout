//! The real program: commands that start `routd serve` and talk to it. Uses a folder of its own, so it never
//! touches a `routd` that is running.
#![cfg(unix)]

use std::{
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

struct Routd(PathBuf);

impl Routd {
    fn new(name: &str) -> Self {
        // Short, since a pipe's path can't be long.
        Self(std::env::temp_dir().join(format!("routd-{name}-{}", std::process::id())))
    }

    fn command(&self, line: &str) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_routd"));
        command
            .args(line.split(' '))
            .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests"))
            .env("ROUTD_FOLDER", &self.0);
        command
    }

    fn run(&self, line: &str) -> (Option<i32>, String) {
        let Output { status, stdout, .. } = self.command(line).output().unwrap();
        (status.code(), String::from_utf8(stdout).unwrap())
    }
}

impl Drop for Routd {
    fn drop(&mut self) {
        let _ = self.command("quit").output();
        let _ = std::fs::remove_file(self.0.join("pipe"));
        let _ = std::fs::remove_dir(&self.0);
    }
}

#[test]
fn answers_through_the_pipe() {
    let routd = Routd::new("a");
    let (code, answer) = routd.run("find-image --image button.png --in game.png");
    assert_eq!(code, Some(0), "{answer}");
    assert!(answer.starts_with("found=1\nx=260\ny=110\n"), "{answer}");

    let (code, answer) = routd.run("read-text --in game.png --text nothing");
    assert_eq!(code, Some(1), "{answer}");
    let (code, answer) = routd.run("dance");
    assert_eq!(
        (code, answer.as_str()),
        (Some(2), "error=There is no command dance\n")
    );
    // Not as an answer, since it can be large.
    assert_eq!(
        routd.run("dump space"),
        (Some(0), "{\"lines\":[],\"pictures\":{}}\n".to_string())
    );
    // A second one leaves it to the first.
    assert_eq!(routd.run("serve").0, Some(0));

    use std::os::unix::fs::MetadataExt;
    assert_eq!(std::fs::metadata(&routd.0).unwrap().mode() & 0o777, 0o700);
}

#[test]
fn answers_others_while_one_waits_and_stops() {
    let routd = Routd::new("b");
    let mut waiting = routd
        .command("read-text --in game.png --text nothing --wait -1")
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    sleep(Duration::from_millis(500));
    assert!(waiting.try_wait().unwrap().is_none());
    let (code, answer) = routd.run("read-text --in game.png");
    assert_eq!(code, Some(0), "{answer}");
    waiting.kill().unwrap();
    waiting.wait().unwrap();

    assert_eq!(routd.run("quit").0, Some(0));
    let start = Instant::now();
    while std::os::unix::net::UnixStream::connect(routd.0.join("pipe")).is_ok() {
        assert!(start.elapsed() < Duration::from_secs(5), "it still runs");
        sleep(Duration::from_millis(20));
    }
    // There is nothing to stop anymore.
    assert_eq!(routd.run("quit").0, Some(0));
}

#[test]
fn keeps_looking_until_nobody_listens() {
    use std::io::{BufRead, BufReader};

    let routd = Routd::new("c");
    let mut watching = routd
        .command("find-image --image button.png --in game.png --every 20")
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut answer = String::new();
    BufReader::new(watching.stdout.take().unwrap())
        .read_line(&mut answer)
        .unwrap();
    assert!(answer.contains("260"), "{answer}");
    // Still there, without saying the same again.
    sleep(Duration::from_millis(200));
    assert!(watching.try_wait().unwrap().is_none());
    watching.kill().unwrap();
    watching.wait().unwrap();
    assert_eq!(
        routd.run("find-image --image button.png --in game.png").0,
        Some(0)
    );
}
