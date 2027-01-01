//! What the spaces did, line by line. Only in memory, and only the latest. See docs/design/running.md, Logs.

use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Condvar, Mutex, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// For each space.
const MOST_LINES: usize = 50_000;
/// Of text, for when the lines are long.
const MOST_BYTES: usize = 16 << 20;
const LONGEST_TEXT: usize = 2_000;
/// So the first answer for a long log comes in parts.
const BATCH: usize = 5_000;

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

#[derive(Default)]
struct Log {
    lines: VecDeque<Line>,
    bytes: usize,
    count: u64,
    clears: u64,
}

/// Where a reader is: the last number it got, and how often the log was cleared by then.
pub type Place = Option<(u64, u64)>;

#[derive(Default)]
pub struct Logs {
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
        log.bytes += text.len();
        log.lines.push_back(Line {
            number: log.count,
            at: u64::try_from(now.as_millis()).unwrap_or_default(),
            kind: kind.to_string(),
            level: level.to_string(),
            flow,
            depth,
            node,
            ms,
            text,
        });
        while log.lines.len() > MOST_LINES || log.bytes > MOST_BYTES {
            let Some(oldest) = log.lines.pop_front() else {
                break;
            };
            log.bytes -= oldest.text.len();
        }
        self.changed.notify_all();
    }

    pub fn clear(&self, id: &str) {
        let mut spaces = self.spaces.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(log) = spaces.get_mut(id) {
            log.lines = VecDeque::new();
            log.bytes = 0;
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
