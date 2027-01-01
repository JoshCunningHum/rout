use super::*;

#[test]
fn a_name_stays_in_the_folder() {
    assert!(check_name("0b8f9f0e-5a0c-4f0e-9d53-0a6f3a1c2b4d").is_ok());
    for name in ["", "..", "a/b", "a\\b", "C:", &"a".repeat(65)] {
        assert!(check_name(name).is_err(), "{name}");
    }
}

#[test]
fn says_what_ahk_found() {
    let lines = |text: &str| text.lines().map(String::from).collect::<Vec<_>>();
    let found = lines("\nC:\\a (b)\\space.ahk (12) : ==> Missing \"}\"\n     Specifically: x");
    assert_eq!(
        problem_in(&found),
        Some("Missing \"}\" (line 12)".to_string())
    );
    assert_eq!(problem_in(&lines("Other")), Some("Other".to_string()));
    assert_eq!(problem_in(&[]), None);
}

/// With a stand-in for AHK, see process.rs. On Windows, scripts/check-running.ps1 uses the real one.
#[cfg(not(windows))]
mod running {
    use super::*;
    use std::process::Command;

    const WAITS: &str = "trap 'exit 0' TERM\necho ready 3 123\nwhile :; do sleep 0.02; done\n";

    fn write(id: &str, version: &str, script: &str) -> PathBuf {
        let folder = process::folder().unwrap().join(id).join(version);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("space.ahk"), script).unwrap();
        folder
    }

    /// `a 1 running, b 2 failed: Why`
    fn text_of(spaces: &Spaces) -> String {
        let status = spaces.status().spaces;
        let lines = status.iter().map(|space| {
            let state = format!("{:?}", space.state).to_lowercase();
            let error = space.error.as_ref().map(|error| format!(": {error}"));
            format!(
                "{} {} {state}{}",
                space.id,
                space.version,
                error.unwrap_or_default()
            )
        });
        lines.collect::<Vec<_>>().join(", ")
    }

    fn wait_for(spaces: &Spaces, wanted: &str) {
        let start = Instant::now();
        while text_of(spaces) != wanted {
            assert!(
                start.elapsed() < Duration::from_secs(10),
                "{}",
                text_of(spaces)
            );
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn was_released(held: &str) -> bool {
        let file = process::folder().unwrap().join("released");
        fs::read_to_string(file).is_ok_and(|text| text.lines().any(|line| line == held))
    }

    fn is_alive(pid: &str) -> bool {
        let found = Command::new("kill").args(["-0", pid]).output().unwrap();
        found.status.success()
    }

    #[test]
    fn starts_replaces_and_stops() {
        let spaces = Arc::new(Spaces::default());
        let old = write("a1", "1", WAITS);
        write("b1", "1", WAITS);
        spaces.run("a1", "1").unwrap();
        spaces.run("b1", "1").unwrap();
        assert_eq!(text_of(&spaces), "a1 1 running, b1 1 running");

        // One that doesn't load leaves the old one alone.
        let broken = write("a1", "2", "broken");
        assert_eq!(
            spaces.run("a1", "2"),
            Err("This is broken (line 7)".to_string())
        );
        assert_eq!(text_of(&spaces), "a1 1 running, b1 1 running");

        let new = write("a1", "3", WAITS);
        spaces.run("a1", "3").unwrap();
        assert_eq!(text_of(&spaces), "a1 3 running, b1 1 running");
        assert!(new.exists() && !old.exists() && !broken.exists());

        spaces.stop("a1");
        spaces.stop("a1");
        assert!(spaces.run("../b1", "1").is_err());
        assert!(spaces.run("b1", "9").is_err());
        assert_eq!(text_of(&spaces), "b1 1 running");
        assert!(spaces.is_busy());
        spaces.close();
        assert!(!spaces.is_busy());
        assert!(spaces.run("b1", "1").is_err());
    }

    #[test]
    fn says_what_went_wrong() {
        let spaces = Arc::new(Spaces::default());
        write("a2", "1", "broken");
        assert!(spaces.run("a2", "1").is_err());
        assert_eq!(text_of(&spaces), "a2 1 failed: This is broken (line 7)");

        write("a2", "2", "echo Oh no >&2; exit 3");
        assert_eq!(spaces.run("a2", "2"), Err("Oh no".to_string()));
        assert_eq!(text_of(&spaces), "a2 2 failed: Oh no");

        let crashes =
            "echo ready 3 123; echo held 65; echo error Step: gone; echo other; sleep 0.3; exit 3";
        write("a2", "3", crashes);
        spaces.run("a2", "3").unwrap();
        wait_for(&spaces, "a2 3 running: Step: gone");
        assert_eq!(spaces.status().spaces[0].mistakes, 1);
        wait_for(&spaces, "a2 3 failed: It stopped by itself with code 3");
        assert!(was_released("[65]"));
    }

    #[test]
    fn keeps_the_log_when_a_space_stops() {
        let spaces = Arc::new(Spaces::default());
        let texts = || {
            let batch = spaces.logs.next("a6", &mut None, LOOK_AGAIN).unwrap();
            let lines = batch.lines.into_iter().map(|line| line.text);
            lines.collect::<Vec<_>>().join(", ")
        };
        let logs = format!("echo log step info 1 0 n 5 Found\n{WAITS}");
        write("a6", "1", &logs);
        spaces.run("a6", "1").unwrap();
        write("a6", "2", WAITS);
        spaces.run("a6", "2").unwrap();
        write("a6", "3", "broken");
        assert!(spaces.run("a6", "3").is_err());
        spaces.stop("a6");
        assert_eq!(
            texts(),
            "Found, Running, Restarting, Running, This is broken (line 7), Stopped"
        );
        spaces.logs.clear("a6");
        assert_eq!(texts(), "");

        // A script can do that itself.
        let clears = format!("echo log step info 1 0 n 5 Found\necho clear\n{WAITS}");
        write("a6", "4", &clears);
        spaces.run("a6", "4").unwrap();
        spaces.stop("a6");
        assert_eq!(texts(), "Running, Stopped");
    }

    #[test]
    fn asks_a_script_for_its_values() {
        let spaces = Arc::new(Spaces::default());
        assert!(spaces.values("a7").is_err());
        let answers = format!("say() {{ echo 'values {{\"n\":5}}'; }}\ntrap say USR1\n{WAITS}");
        write("a7", "1", &answers);
        spaces.run("a7", "1").unwrap();
        for _ in 0..2 {
            assert_eq!(spaces.values("a7"), Ok("{\"n\":5}".to_string()));
        }
        spaces.stop("a7");
        assert!(spaces.values("a7").is_err());

        write("a7", "2", &format!("trap '' USR1\n{WAITS}"));
        spaces.run("a7", "2").unwrap();
        let start = Instant::now();
        assert!(spaces.values("a7").is_err());
        assert!(start.elapsed() >= ANSWER_TIME);
        assert_eq!(text_of(&spaces), "a7 2 running");
        spaces.stop("a7");
    }

    #[test]
    fn ends_a_script_that_does_not_listen() {
        let spaces = Arc::new(Spaces::default());
        let stays =
            "trap '' TERM\necho held 160,66\necho ready 3 123\nwhile :; do sleep 0.02; done\n";
        write("a3", "1", stays);
        spaces.run("a3", "1").unwrap();
        let start = Instant::now();
        spaces.stop("a3");
        assert!(start.elapsed() >= EXIT_TIME);
        assert_eq!(text_of(&spaces), "");
        assert!(was_released("[160, 66]"));
    }

    #[test]
    fn stops_everything_and_goes_on() {
        let spaces = Arc::new(Spaces::default());
        let go = process::folder().unwrap().join("go");
        let panics = format!(
            "trap 'exit 0' TERM\necho ready 3 123\nwhile [ ! -e {0} ]; do sleep 0.02; done\nrm {0}\necho panic\n",
            go.display()
        );
        write("a4", "1", WAITS);
        write("b4", "1", &panics);
        spaces.run("a4", "1").unwrap();
        spaces.run("b4", "1").unwrap();
        fs::write(&go, "").unwrap();
        wait_for(&spaces, "a4 1 suspended, b4 1 suspended");
        assert!(spaces.status().suspended);

        // What is turned on now waits too.
        write("c4", "1", WAITS);
        spaces.run("c4", "1").unwrap();
        spaces.stop("a4");
        assert_eq!(text_of(&spaces), "b4 1 suspended, c4 1 suspended");
        spaces.resume().unwrap();
        assert_eq!(text_of(&spaces), "b4 1 running, c4 1 running");

        // Right after each other, while they are still on their way out.
        spaces.suspend();
        spaces.resume().unwrap();
        assert_eq!(text_of(&spaces), "b4 1 running, c4 1 running");
        assert!(!spaces.status().suspended);
        spaces.close();
    }

    #[test]
    fn tells_what_changes_and_leaves_nothing_behind() {
        let spaces = Arc::new(Spaces::default());
        let mut revision = None;
        assert!(spaces.next_status(&mut revision, LOOK_AGAIN).is_some());
        assert!(spaces.next_status(&mut revision, LOOK_AGAIN).is_none());

        let file = process::folder().unwrap().join("pid");
        write("a5", "1", &format!("echo $$ > {}\n{WAITS}", file.display()));
        spaces.run("a5", "1").unwrap();
        assert!(spaces.next_status(&mut revision, LOOK_AGAIN).is_some());
        let pid = fs::read_to_string(file).unwrap();
        assert!(is_alive(pid.trim()));
        spaces.close();
        assert!(!is_alive(pid.trim()));
        assert!(spaces.next_status(&mut revision, LOOK_AGAIN).is_some());
    }
}
