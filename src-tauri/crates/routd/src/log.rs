//! What the spaces did, line by line. Only in memory, and only the latest. See docs/design/running.md, Logs.

use crate::pictures::{Look, Marks, Pictures, Taken};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    sync::{Arc, Condvar, Mutex, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// For each space.
const MOST_LINES: usize = 50_000;
/// Of text and details, for when the lines are long.
const MOST_BYTES: usize = 32 << 20;
const LONGEST_TEXT: usize = 2_000;
/// Of details, which would be of no use when they are cut.
const LONGEST_DETAILS: usize = 64 << 10;
/// So the first answer for a long log comes in parts.
const BATCH: usize = 5_000;
/// Of the pictures in a dump. With the lines, it has to fit in the file of a space.
const MOST_DUMPED: usize = 32 << 20;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Line {
    /// Goes up by one for each line of a space.
    pub number: u64,
    /// In ms since 1970.
    pub at: u64,
    /// `space`, `start`, `step`, `call`, `message` or `end`.
    pub kind: String,
    /// `info`, `warning` or `error`.
    pub level: String,
    /// 0 when it isn't about one.
    pub flow: u64,
    /// How many calls it's in.
    pub depth: u64,
    pub node: Option<String>,
    /// How long it took.
    pub ms: u64,
    pub text: String,
    /// Only given to who asks for it, as the JSON that the script wrote.
    #[serde(skip)]
    pub details: Option<Arc<str>>,
    /// The number of its picture.
    #[serde(skip)]
    pub picture: Option<u64>,
}

impl Line {
    fn size(&self) -> usize {
        self.text.len() + self.details.as_ref().map_or(0, |details| details.len())
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Batch {
    /// Forget what came before this.
    pub reset: bool,
    pub lines: Vec<Line>,
}

impl Batch {
    /// Whether there can be more already.
    pub fn is_full(&self) -> bool {
        self.lines.len() == BATCH
    }
}

/// A whole log, to look at somewhere else.
#[derive(Debug, Serialize)]
pub struct Dump {
    pub lines: Vec<DumpedLine>,
    /// JPEG files in base64, by their id.
    pub pictures: BTreeMap<String, String>,
}

#[derive(Debug, Serialize)]
pub struct DumpedLine {
    #[serde(flatten)]
    pub line: Line,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
    /// Null when there was one that is gone, or that didn't fit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<Option<DumpedPicture>>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DumpedPicture {
    /// Of its file. A screen that stayed the same is only there once.
    pub id: String,
    #[serde(flatten)]
    pub marks: Marks,
}

#[derive(Default)]
struct Log {
    lines: VecDeque<Line>,
    bytes: usize,
    count: u64,
    clears: u64,
    /// For the next line of a script.
    details: Option<Arc<str>>,
    /// For the next line of a flow.
    pictures: BTreeMap<u64, u64>,
}

/// Where a reader is: the last number it got, and how often the log was cleared by then.
pub type Place = Option<(u64, u64)>;

#[derive(Default)]
pub struct Logs {
    pictures: Pictures,
    spaces: Mutex<BTreeMap<String, Log>>,
    changed: Condvar,
}

impl Logs {
    /// About the space itself.
    pub fn say(&self, id: &str, level: &str, text: &str) {
        self.add(id, "space", level, (0, 0), None, 0, text.to_string());
    }

    /// What a script wrote: `KIND LEVEL FLOW DEPTH NODE MS TEXT`, with `\n` for a line break and `\\` for a backslash.
    pub fn hear(&self, id: &str, line: &str) {
        let mut parts = line.splitn(7, ' ');
        let mut next = || parts.next();
        let (Some(kind), Some(level), Some(flow), Some(depth), Some(node), Some(ms)) =
            (next(), next(), next(), next(), next(), next())
        else {
            return;
        };
        let text = next().unwrap_or_default();
        // A script node can print something that only looks like it.
        let (Ok(flow), Ok(depth), Ok(ms)) = (flow.parse(), depth.parse(), ms.parse()) else {
            return;
        };
        let is_known = ["space", "start", "step", "call", "message", "end"].contains(&kind)
            && ["info", "warning", "error"].contains(&level);
        if is_known {
            let node = (node != "-").then(|| node.to_string());
            self.add(id, kind, level, (flow, depth), node, ms, plain(text));
        }
    }

    /// Everything about the next line: `more JSON`.
    pub fn hear_details(&self, id: &str, details: &str) {
        let mut spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
        let log = spaces.entry(id.to_string()).or_default();
        log.details = (details.len() <= LONGEST_DETAILS).then(|| details.into());
    }

    /// The mouse is about to do something: `look FLOW X Y`, and then where it comes from, if that matters.
    pub fn hear_look(&self, id: &str, line: &str) {
        let numbers: Option<Vec<i64>> = line.split(' ').map(|part| part.parse().ok()).collect();
        let Some([flow, place @ ..]) = numbers.as_deref() else {
            return;
        };
        let point = |x: i64, y: i64| Some((i32::try_from(x).ok()?, i32::try_from(y).ok()?));
        let (at, from) = match *place {
            [x, y] => (point(x, y), None),
            [x, y, from_x, from_y] => (point(x, y), point(from_x, from_y)),
            _ => return,
        };
        if let (Some(at), Ok(flow)) = (at, u64::try_from(*flow)) {
            self.expect(id, flow, self.pictures.look(id, Look { at, from }));
        }
    }

    /// Where a flow looked for something.
    pub fn keep(&self, id: &str, flow: u64, taken: Taken) {
        self.expect(id, flow, self.pictures.keep(id, taken));
    }

    fn expect(&self, id: &str, flow: u64, picture: Option<u64>) {
        let Some(picture) = picture else { return };
        let mut spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
        let log = spaces.entry(id.to_string()).or_default();
        log.pictures.insert(flow, picture);
    }

    /// The details of a line and the number of its picture.
    pub fn details(&self, id: &str, number: u64) -> Option<(Option<Arc<str>>, Option<u64>)> {
        let spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
        let lines = &spaces.get(id)?.lines;
        let index = number.checked_sub(lines.front()?.number)?;
        let line = lines.get(usize::try_from(index).ok()?)?;
        Some((line.details.clone(), line.picture))
    }

    /// Everything there is about a space, with the latest pictures when not all of them fit.
    pub fn dump(&self, id: &str) -> Dump {
        self.dump_within(id, MOST_DUMPED)
    }

    fn dump_within(&self, id: &str, most: usize) -> Dump {
        // Only copied while it's locked, since the scripts wait for that.
        let lines: Vec<Line> = {
            let spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
            let log = spaces.get(id);
            log.map_or_else(Vec::new, |log| log.lines.iter().cloned().collect())
        };
        let mut files = BTreeMap::new();
        let mut kept = HashMap::new();
        let mut bytes = 0;
        for (number, marks, key, file) in self.pictures.all(id).into_iter().rev() {
            let id = format!("{key:016x}");
            if !files.contains_key(&id) {
                if bytes + file.len() > most {
                    break;
                }
                bytes += file.len();
                files.insert(id.clone(), STANDARD.encode(file));
            }
            kept.insert(number, DumpedPicture { id, marks });
        }
        let lines = lines
            .into_iter()
            .map(|line| DumpedLine {
                details: line
                    .details
                    .as_deref()
                    .and_then(|details| serde_json::from_str(details).ok()),
                picture: line.picture.map(|number| kept.get(&number).cloned()),
                line,
            })
            .collect();
        Dump {
            lines,
            pictures: files,
        }
    }

    pub fn pictures(&self) -> &Pictures {
        &self.pictures
    }

    #[expect(clippy::too_many_arguments)]
    fn add(
        &self,
        id: &str,
        kind: &str,
        level: &str,
        (flow, depth): (u64, u64),
        node: Option<String>,
        ms: u64,
        mut text: String,
    ) {
        if let Some((end, _)) = text.char_indices().nth(LONGEST_TEXT) {
            text.truncate(end);
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let mut spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
        let log = spaces.entry(id.to_string()).or_default();
        log.count += 1;
        // What routd says itself has none, and can come in between.
        let (details, picture) = if kind == "space" && node.is_none() && flow == 0 {
            (None, None)
        } else {
            (log.details.take(), log.pictures.remove(&flow))
        };
        let line = Line {
            number: log.count,
            at: u64::try_from(now.as_millis()).unwrap_or_default(),
            kind: kind.to_string(),
            level: level.to_string(),
            flow,
            depth,
            node,
            ms,
            text,
            details,
            // One that was left over is from a flow that was stopped.
            picture: picture.filter(|_| kind != "start"),
        };
        log.bytes += line.size();
        log.lines.push_back(line);
        while log.lines.len() > MOST_LINES || log.bytes > MOST_BYTES {
            let Some(oldest) = log.lines.pop_front() else {
                break;
            };
            log.bytes -= oldest.size();
        }
        self.changed.notify_all();
    }

    pub fn clear(&self, id: &str) {
        self.pictures.clear(id);
        let mut spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(log) = spaces.get_mut(id) {
            log.lines = VecDeque::new();
            log.bytes = 0;
            log.details = None;
            log.pictures.clear();
            log.clears += 1;
            self.changed.notify_all();
        }
    }

    /// What came after `place`, or nothing when that stays empty for `time`. The first one is always there.
    pub fn next(&self, id: &str, place: &mut Place, time: Duration) -> Option<Batch> {
        let is_same = |spaces: &mut BTreeMap<String, Log>| {
            let now = spaces.get(id).map_or((0, 0), |log| (log.count, log.clears));
            *place == Some(now)
        };
        let (spaces, waited) = self
            .changed
            .wait_timeout_while(
                self.spaces.lock().unwrap_or_else(PoisonError::into_inner),
                time,
                is_same,
            )
            .unwrap_or_else(PoisonError::into_inner);
        if waited.timed_out() {
            return None;
        }
        let Some(log) = spaces.get(id) else {
            *place = Some((0, 0));
            return Some(Batch {
                reset: true,
                lines: Vec::new(),
            });
        };
        let after = place
            .filter(|(_, clears)| *clears == log.clears)
            .map(|(number, _)| number);
        // The numbers have no gaps, so the place of a line can be worked out.
        let first = log.lines.front().map_or(log.count, |line| line.number - 1);
        let skipped = after.unwrap_or_default().saturating_sub(first);
        let skipped = usize::try_from(skipped).unwrap_or(usize::MAX);
        let lines: Vec<Line> = log
            .lines
            .iter()
            .skip(skipped)
            .take(BATCH)
            .cloned()
            .collect();
        let last = lines.last().map_or(log.count, |line| line.number);
        *place = Some((last, log.clears));
        Some(Batch {
            reset: after.is_none(),
            lines,
        })
    }
}

fn plain(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut letters = text.chars();
    while let Some(letter) = letters.next() {
        match letter {
            '\\' => match letters.next() {
                Some('n') => plain.push('\n'),
                Some(other) => plain.push(other),
                None => plain.push('\\'),
            },
            _ => plain.push(letter),
        }
    }
    plain
}

#[cfg(test)]
mod tests {
    use super::*;

    const NO_TIME: Duration = Duration::ZERO;

    fn numbers(batch: &Batch) -> (bool, Vec<u64>) {
        let numbers = batch.lines.iter().map(|line| line.number);
        (batch.reset, numbers.collect())
    }

    #[test]
    fn reads_what_a_script_says() {
        let logs = Logs::default();
        logs.hear("a", "step warning 3 2 node-1 12 C:\\\\new\\nline two");
        logs.hear("a", "end info 3 0 - 40 ");
        for other in [
            "",
            "step",
            "step info x 0 - 1 a",
            "step info 1 x - 1 a",
            "step loud 1 0 - 1 a",
            "other info 1 0 - 1 a",
        ] {
            logs.hear("a", other);
        }
        let lines = logs.next("a", &mut None, NO_TIME).unwrap().lines;
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].text, "C:\\new\nline two");
        assert_eq!((lines[0].flow, lines[0].depth, lines[0].ms), (3, 2, 12));
        assert_eq!(lines[0].node.as_deref(), Some("node-1"));
        assert_eq!(
            (lines[1].node.as_deref(), lines[1].text.as_str()),
            (None, "")
        );
    }

    #[test]
    fn keeps_the_details_of_a_line() {
        let logs = Logs::default();
        logs.hear_details("a", r#"{"x":1}"#);
        // Not about a flow, so the details aren't for this one.
        logs.say("a", "info", "Running");
        logs.hear("a", "step info 3 0 node 1 one");
        logs.hear("a", "step info 3 0 node 1 two");
        let details = |number| {
            let (details, _) = logs.details("a", number)?;
            details.map(|details| details.to_string())
        };
        assert_eq!(details(1), None);
        assert_eq!(details(2).as_deref(), Some(r#"{"x":1}"#));
        assert_eq!(details(3), None);
        assert_eq!(logs.details("a", 0), None);
        assert_eq!(logs.details("a", 4), None);
        assert_eq!(logs.details("b", 1), None);

        // A reader doesn't get them, since there can be many.
        let batch = logs.next("a", &mut None, NO_TIME).unwrap();
        assert!(!serde_json::to_string(&batch).unwrap().contains("details"));

        logs.hear_details("a", &"x".repeat(LONGEST_DETAILS + 1));
        logs.hear("a", "step info 3 0 node 1 long");
        assert_eq!(details(4), None);
    }

    #[test]
    fn gives_a_picture_to_the_next_line_of_its_flow() {
        let logs = Logs::default();
        let keep = |flow| {
            let taken = Taken {
                picture: detect::Picture::new(2, 2, vec![9; 16]).unwrap(),
                area: None,
                targets: Vec::new(),
                at: None,
                from: None,
            };
            logs.keep("a", flow, taken);
        };
        let picture = |number| logs.details("a", number).unwrap().1;
        keep(1);
        logs.hear("a", "step info 2 0 node 1 other flow");
        logs.hear("a", "step info 1 0 node 1 its own");
        logs.hear("a", "step info 1 0 node 1 the next");
        assert_eq!((picture(1), picture(3)), (None, None));
        let number = picture(2).unwrap();
        assert!(logs.pictures().get("a", number).is_some());

        // The flow was stopped before it said what it did.
        keep(1);
        logs.hear("a", "start info 1 0 node 0 ");
        logs.hear("a", "step info 1 0 node 1 new");
        assert_eq!((picture(4), picture(5)), (None, None));

        logs.clear("a");
        assert_eq!(logs.pictures().get("a", number), None);
    }

    #[test]
    fn dumps_everything_with_the_latest_pictures() {
        let logs = Logs::default();
        let keep = |color| {
            let taken = Taken {
                picture: detect::Picture::new(2, 2, vec![color; 16]).unwrap(),
                area: None,
                targets: Vec::new(),
                at: Some((1, 1)),
                from: None,
            };
            logs.keep("a", 1, taken);
            let number = logs.spaces.lock().unwrap()["a"].pictures[&1];
            // Waits until it's ready.
            let (_, file) = logs.pictures().get("a", number).unwrap();
            logs.hear("a", "step info 1 0 node 1 x");
            file.len()
        };
        logs.hear_details("a", r#"{"x":1}"#);
        logs.hear("a", "step info 1 0 node 1 first");
        keep(9);
        let size = keep(200);
        keep(200);

        let dump = serde_json::to_value(logs.dump("a")).unwrap();
        let lines = dump["lines"].as_array().unwrap();
        assert_eq!(lines.len(), 4);
        assert_eq!(
            (&lines[0]["text"], &lines[0]["details"]["x"]),
            (&"first".into(), &1.into())
        );
        assert!(lines[0].get("picture").is_none() && lines[1].get("details").is_none());
        assert_eq!(lines[1]["picture"]["at"], serde_json::json!([1, 1]));
        assert_eq!(lines[2]["picture"]["id"], lines[3]["picture"]["id"]);
        assert_eq!(dump["pictures"].as_object().unwrap().len(), 2);

        let small = logs.dump_within("a", size);
        assert_eq!(small.pictures.len(), 1);
        assert!(matches!(small.lines[1].picture, Some(None)));
        assert!(matches!(small.lines[2].picture, Some(Some(_))));
        assert!(logs.dump("b").lines.is_empty());
    }

    #[test]
    fn details_count_for_the_limit() {
        let logs = Logs::default();
        let long = "x".repeat(LONGEST_DETAILS);
        for _ in 0..2 * MOST_BYTES / LONGEST_DETAILS {
            logs.hear_details("a", &long);
            logs.hear("a", "step info 1 0 node 1 x");
        }
        let spaces = logs.spaces.lock().unwrap();
        let log = &spaces["a"];
        assert!(log.bytes <= MOST_BYTES && log.bytes > MOST_BYTES / 2);
        assert_eq!(log.bytes, log.lines.iter().map(Line::size).sum::<usize>());
    }

    #[test]
    fn gives_each_reader_what_is_new() {
        let logs = Logs::default();
        let (mut one, mut two) = (None, None);
        assert_eq!(
            numbers(&logs.next("a", &mut one, NO_TIME).unwrap()),
            (true, vec![])
        );
        assert_eq!(logs.next("a", &mut one, NO_TIME), None);
        logs.say("a", "info", "x");
        logs.say("b", "info", "x");
        assert_eq!(
            numbers(&logs.next("a", &mut one, NO_TIME).unwrap()),
            (false, vec![1])
        );
        logs.say("a", "info", "x");
        assert_eq!(
            numbers(&logs.next("a", &mut one, NO_TIME).unwrap()),
            (false, vec![2])
        );
        assert_eq!(
            numbers(&logs.next("a", &mut two, NO_TIME).unwrap()),
            (true, vec![1, 2])
        );

        logs.clear("a");
        assert_eq!(
            numbers(&logs.next("a", &mut one, NO_TIME).unwrap()),
            (true, vec![])
        );
        assert_eq!(logs.next("a", &mut one, NO_TIME), None);
        logs.say("a", "info", "x");
        assert_eq!(
            numbers(&logs.next("a", &mut one, NO_TIME).unwrap()),
            (false, vec![3])
        );
    }

    #[test]
    fn only_keeps_the_latest() {
        let logs = Logs::default();
        let mut place = None;
        logs.say("a", "info", "x");
        logs.next("a", &mut place, NO_TIME);
        for _ in 0..MOST_LINES + 9 {
            logs.say("a", "info", "x");
        }
        let mut count = 0;
        let mut first = None;
        while let Some(batch) = logs.next("a", &mut place, NO_TIME) {
            assert!(!batch.reset);
            first = first.or(batch.lines.first().map(|line| line.number));
            count += batch.lines.len();
        }
        assert_eq!((count, first), (MOST_LINES, Some(11)));

        let long = "é".repeat(LONGEST_TEXT + 1);
        for _ in 0..MOST_LINES {
            logs.say("b", "info", &long);
        }
        let spaces = logs.spaces.lock().unwrap();
        assert!(spaces["b"].bytes <= MOST_BYTES && spaces["b"].lines.len() < MOST_LINES);
        assert_eq!(spaces["b"].lines[0].text.chars().count(), LONGEST_TEXT);
    }
}
