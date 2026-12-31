use crate::{
    answer::Answer,
    command::{Command, Result, Search, parse},
    pipe,
    search::{self, File, Live, Tools},
};
use interprocess::local_socket::{Stream, prelude::*};
use screen::Screen;
use std::{
    process::exit,
    sync::{
        Arc,
        mpsc::{RecvTimeoutError, Sender, channel},
    },
    thread,
    time::Duration,
};

/// It has no spaces to run yet, so it stops when nobody used it for this long.
const IDLE_TIME: Duration = Duration::from_secs(10 * 60);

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
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (events, tools) = (events.clone(), Arc::clone(&tools));
            thread::spawn(move || {
                let _ = events.send(Event::Started);
                handle(stream, &events, &tools);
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
            Err(RecvTimeoutError::Timeout) if running > 0 => {}
            Ok(Event::Quit) | Err(_) => exit(0),
        }
    }
}

fn handle(mut stream: Stream, events: &Sender<Event>, tools: &Tools) {
    let command = pipe::read_request(&mut stream).and_then(|request| parse(&request.arguments));
    let answer = match command {
        Ok(Command::Quit) => {
            let _ = pipe::send(&mut stream, &Answer::done());
            let _ = events.send(Event::Quit);
            return;
        }
        Ok(Command::Search(search)) => find(&search, &mut stream, events, tools),
        Err(error) => Err(error),
    };
    // It fails when nobody waits for it anymore.
    let _ = pipe::send(&mut stream, &answer.unwrap_or_else(Answer::error));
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
