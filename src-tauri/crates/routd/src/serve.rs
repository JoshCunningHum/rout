use crate::{
    answer::Answer,
    command::{Command, Result, Search, parse},
    pipe,
    search::{self, File, Live, Tools},
    spaces::Spaces,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use interprocess::local_socket::{Stream, prelude::*};
use screen::Screen;
use serde::Serialize;
use std::{
    cell::RefCell,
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
    let request = pipe::read_request(&mut stream);
    let plain = request.as_ref().is_ok_and(|request| request.plain);
    let command = request.and_then(|request| parse(&request.arguments));
    let answer = match command {
        Ok(Command::Quit) => {
            spaces.close();
            let _ = pipe::send(&mut stream, &Answer::done(), plain);
            let _ = events.send(Event::Quit);
            return;
        }
        Ok(Command::Status) => {
            let _ = send_line(&mut stream, &spaces.status());
            return;
        }
        Ok(Command::Watch) => return watch(&mut stream, spaces),
        Ok(Command::Log(space)) => return log(&mut stream, spaces, &space),
        Ok(Command::Dump(space)) => {
            let _ = send_line(&mut stream, &spaces.logs.dump(&space));
            return;
        }
        Ok(Command::More(space, line)) => more(spaces, &space, line),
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
        Ok(Command::Search(search)) => match search.every {
            Some(every) => match keep_looking(&search, every, &mut stream, plain, events, tools) {
                Ok(()) => return,
                Err(error) => Err(error),
            },
            None => find(&search, &mut stream, events, tools, spaces),
        },
        Err(error) => Err(error),
    };
    // It fails when nobody waits for it anymore.
    let _ = pipe::send(&mut stream, &answer.unwrap_or_else(Answer::error), plain);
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

/// What is behind a line of a log. `picture` says what to draw on the JPEG in `data`, and is empty when that is gone.
fn more(spaces: &Spaces, space: &str, line: u64) -> Result<Answer> {
    let logs = &spaces.logs;
    let (details, picture) = logs
        .details(space, line)
        .ok_or("This line is no longer there")?;
    let mut answer = Answer::done();
    if let Some(details) = details {
        answer = answer.with("details", details);
    }
    if let Some(number) = picture {
        let kept = logs.pictures().get(space, number);
        let marks = match &kept {
            Some((marks, _)) => serde_json::to_string(marks).map_err(|error| error.to_string())?,
            None => String::new(),
        };
        answer = answer.with("picture", marks);
        if let Some((_, file)) = kept {
            answer = answer.with("data", STANDARD.encode(file));
        }
    }
    Ok(answer)
}

fn find(
    search: &Search,
    stream: &mut Stream,
    events: &Sender<Event>,
    tools: &Tools,
    spaces: &Spaces,
) -> Result<Answer> {
    let is_gone = || pipe::is_closed(stream);
    if let Some(file) = &search.picture {
        return search::run(search, tools, &mut File::new(file, search)?, is_gone)
            .map(|(answer, _)| answer);
    }
    screen::check_permission()?;
    let (answer, taken) = search::run(search, tools, &mut live(search, events, tools), is_gone)?;
    if let Some((space, flow)) = &search.keep {
        spaces.logs.keep(space, *flow, taken);
    }
    Ok(answer)
}

fn live<'a>(
    search: &'a Search,
    events: &'a Sender<Event>,
    tools: &'a Tools,
) -> Live<'a, impl FnMut() -> Result<Arc<Vec<Screen>>>> {
    Live {
        screens: move || tools.screens(|| screens(events)),
        search,
        tools,
    }
}

fn screens(events: &Sender<Event>) -> Result<Vec<Screen>> {
    let stopped = || "routd is stopping".to_string();
    let (reply, screens) = channel();
    events.send(Event::Screens(reply)).map_err(|_| stopped())?;
    screens.recv().map_err(|_| stopped())?
}

/// An answer for each change, until nobody listens anymore.
fn keep_looking(
    search: &Search,
    every: Duration,
    stream: &mut Stream,
    plain: bool,
    events: &Sender<Event>,
    tools: &Tools,
) -> Result<()> {
    // Both use it, but never at the same time.
    let stream = RefCell::new(stream);
    let is_gone = || pipe::is_closed(*stream.borrow_mut());
    let say = |answer: &Answer| pipe::send(*stream.borrow_mut(), answer, plain).is_ok();
    if let Some(file) = &search.picture {
        let mut file = File::new(file, search)?;
        return search::watch(search, every, tools, &mut file, is_gone, say);
    }
    screen::check_permission()?;
    let mut eyes = live(search, events, tools);
    search::watch(search, every, tools, &mut eyes, is_gone, say)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read},
        os::unix::net::UnixStream,
        time::Instant,
    };

    /// Asks like a script does, and gives the other end of the pipe.
    fn ask(request: &str) -> (UnixStream, thread::JoinHandle<()>) {
        let (mut asker, other) = UnixStream::pair().unwrap();
        let (events, _received) = channel();
        asker.write_all(format!("{request}\n").as_bytes()).unwrap();
        let stream = Stream::UdSocket(other.into());
        let handled =
            thread::spawn(move || handle(stream, &events, &Tools::default(), &Arc::default()));
        (asker, handled)
    }

    const TESTS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests");

    #[test]
    fn answers_as_plain_lines_or_json() {
        let find = format!(
            r#""arguments":["find-image","--image","{TESTS}/button.png","--in","{TESTS}/game.png"]"#
        );
        let mut answer = String::new();
        let (mut asker, _) = ask(&format!(r#"{{{find},"plain":true}}"#));
        asker.read_to_string(&mut answer).unwrap();
        assert!(
            answer.starts_with("code=0\nfound=1\nx=260\ny=110\n"),
            "{answer}"
        );
        assert!(answer.ends_with("\n\n"), "{answer}");

        answer.clear();
        let (asker, _) = ask(&format!("{{{find}}}"));
        BufReader::new(asker).read_line(&mut answer).unwrap();
        assert!(
            answer.starts_with(r#"{"code":0,"values":[["found","1"]"#),
            "{answer}"
        );

        answer.clear();
        let (mut asker, _) = ask(r#"{"arguments":["dance"],"plain":true}"#);
        asker.read_to_string(&mut answer).unwrap();
        assert_eq!(answer, "code=2\nerror=There is no command dance\n\n");
    }

    #[test]
    fn says_more_than_once_when_it_keeps_looking() {
        let (mut asker, handled) = ask(&format!(
            r#"{{"arguments":["find-image","--image","{TESTS}/button.png","--in","{TESTS}/game.png","--every","10"],"plain":true}}"#
        ));
        let mut answer = [0; 32];
        asker.read_exact(&mut answer).unwrap();
        assert!(answer.starts_with(b"code=0\nfound=1\nx=260\ny=110\n"));
        thread::sleep(Duration::from_millis(50));
        assert!(!handled.is_finished(), "it stopped after the first answer");
        drop(asker);
        handled.join().unwrap();
    }

    #[test]
    fn stops_looking_when_the_pipe_closes() {
        let (asker, handled) = ask(&format!(
            r#"{{"arguments":["find-image","--image","{TESTS}/button.png","--in","{TESTS}/game.png","--region","picture:0,0,200,90","--wait","-1"],"plain":true}}"#
        ));
        thread::sleep(Duration::from_millis(200));
        assert!(!handled.is_finished(), "it didn't wait");
        drop(asker);
        let start = Instant::now();
        while !handled.is_finished() {
            assert!(start.elapsed() < Duration::from_secs(5), "it still looks");
            thread::sleep(Duration::from_millis(10));
        }
    }
}
