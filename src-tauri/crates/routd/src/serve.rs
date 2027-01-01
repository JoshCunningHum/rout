use crate::{
    answer::Answer,
    command::{Command, Result, Search, parse},
    pipe,
    search::{self, File, Live, Tools},
    spaces::Spaces,
};
use interprocess::local_socket::{Stream, prelude::*};
use screen::Screen;
use serde::Serialize;
use std::{
    io::Write,
    process::exit,
    sync::{
        Arc,
        mpsc::{RecvTimeoutError, Sender, channel},
    },
    thread,
    time::Duration,
};

/// Without a space to run, it stops when nobody used it for this long.
const IDLE_TIME: Duration = Duration::from_secs(10 * 60);
/// How often `watch` writes an empty line, to notice that nobody listens anymore.
const WATCH_TIME: Duration = Duration::from_secs(5);
/// Between two parts of a log, so a busy space doesn't keep its reader busy too.
const LOG_PAUSE: Duration = Duration::from_millis(100);

/// What only the main thread can do, or has to know.
enum Event {
    /// macOS only gives the names of screens on the main thread.
    Screens(Sender<Result<Vec<Screen>>>),
    Started,
    Finished,
    Quit,
}

pub fn run() -> Result<Answer> {
    let Some(listener) = pipe::listen()? else {
        return Ok(Answer::done());
    };
    let (events, received) = channel();
    let tools = Arc::new(Tools::default());
    let spaces = Arc::new(Spaces::default());
    #[cfg(windows)]
    {
        let (events, to_close) = (events.clone(), Arc::clone(&spaces));
        crate::tray::start(&spaces, move || {
            to_close.close();
            let _ = events.send(Event::Quit);
        });
    }
    let running_spaces = Arc::clone(&spaces);
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (events, tools, spaces) = (events.clone(), Arc::clone(&tools), Arc::clone(&spaces));
            thread::spawn(move || {
                let _ = events.send(Event::Started);
                handle(stream, &events, &tools, &spaces);
                let _ = events.send(Event::Finished);
            });
        }
    });

    let mut running = 0;
    loop {
        match received.recv_timeout(IDLE_TIME) {
            Ok(Event::Screens(reply)) => {
                let _ = reply.send(screen::screens());
            }
            Ok(Event::Started) => running += 1,
            Ok(Event::Finished) => running -= 1,
            Err(RecvTimeoutError::Timeout) if running > 0 || running_spaces.is_busy() => {}
            Ok(Event::Quit) | Err(_) => exit(0),
        }
    }
}

fn handle(mut stream: Stream, events: &Sender<Event>, tools: &Tools, spaces: &Arc<Spaces>) {
    let command = pipe::read_request(&mut stream).and_then(|request| parse(&request.arguments));
    let answer = match command {
        Ok(Command::Quit) => {
            spaces.close();
            let _ = pipe::send(&mut stream, &Answer::done());
            let _ = events.send(Event::Quit);
            return;
        }
        Ok(Command::Status) => {
            let _ = send_line(&mut stream, &spaces.status());
            return;
        }
        Ok(Command::Watch) => return watch(&mut stream, spaces),
        Ok(Command::Log(space)) => return log(&mut stream, spaces, &space),
        Ok(Command::Clear(space)) => {
            spaces.logs.clear(&space);
            Ok(Answer::done())
        }
        Ok(Command::Run(space, version)) => spaces.run(&space, &version).map(|()| Answer::done()),
        Ok(Command::Stop(space)) => {
            spaces.stop(&space);
            Ok(Answer::done())
        }
        Ok(Command::Values(space)) => spaces
            .values(&space)
            .map(|values| Answer::done().with("values", values)),
        Ok(Command::Suspend) => {
            spaces.suspend();
            Ok(Answer::done())
        }
        Ok(Command::Resume) => spaces.resume().map(|()| Answer::done()),
        Ok(Command::Search(search)) => find(&search, &mut stream, events, tools),
        Err(error) => Err(error),
    };
    // It fails when nobody waits for it anymore.
    let _ = pipe::send(&mut stream, &answer.unwrap_or_else(Answer::error));
}

fn send_line(stream: &mut Stream, value: &impl Serialize) -> std::io::Result<()> {
    let line = serde_json::to_string(value)?;
    stream.write_all(format!("{line}\n").as_bytes())
}

fn watch(stream: &mut Stream, spaces: &Spaces) {
    let mut revision = None;
    loop {
        let sent = match spaces.next_status(&mut revision, WATCH_TIME) {
            Some(status) => send_line(stream, &status),
            None => stream.write_all(b"\n"),
        };
        if sent.is_err() {
            return;
        }
    }
}

fn log(stream: &mut Stream, spaces: &Spaces, id: &str) {
    let mut place = None;
    loop {
        let batch = spaces.logs.next(id, &mut place, WATCH_TIME);
        let sent = match &batch {
            Some(batch) => send_line(stream, batch),
            None => stream.write_all(b"\n"),
        };
        if sent.is_err() {
            return;
        }
        if batch.is_some_and(|batch| !batch.is_full()) {
            thread::sleep(LOG_PAUSE);
        }
    }
}

fn find(
    search: &Search,
    stream: &mut Stream,
    events: &Sender<Event>,
    tools: &Tools,
) -> Result<Answer> {
    let is_gone = || pipe::is_closed(stream);
    if let Some(file) = &search.picture {
        return search::run(search, tools, &mut File::new(file, search)?, is_gone);
    }
    screen::check_permission()?;
    let (reply, screens) = channel();
    let stopped = |_| "routd is stopping".to_string();
    events
        .send(Event::Screens(reply))
        .map_err(|_| stopped(()))?;
    let mut live = Live {
        screens: screens.recv().map_err(|_| stopped(()))??,
        search,
    };
    search::run(search, tools, &mut live, is_gone)
}
