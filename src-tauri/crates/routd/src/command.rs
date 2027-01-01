use screen::{Rect, Way};
use std::{path::PathBuf, time::Duration};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, PartialEq)]
pub enum Command {
    Quit,
    /// A space and the version of its script.
    Run(String, String),
    Stop(String),
    Suspend,
    Resume,
    Status,
    Watch,
    Log(String),
    /// A space and the number of a line in its log.
    More(String, u64),
    Clear(String),
    Values(String),
    Dump(String),
    Search(Search),
}

#[derive(Debug, PartialEq)]
pub struct Search {
    pub goal: Goal,
    /// The whole main screen, or the whole picture, when missing.
    pub region: Option<Region>,
    /// None is forever.
    pub wait: Option<Duration>,
    /// Keep looking, this long from one look to the next, and say what changed each time.
    pub every: Option<Duration>,
    /// Also say how close each thing to look for is, and where.
    pub closest: bool,
    pub way: Way,
    /// Look in this picture instead of on the screen.
    pub picture: Option<PathBuf>,
    /// The space and the flow that keep a picture of this for the log.
    pub keep: Option<(String, u64)>,
}

#[derive(Debug, PartialEq)]
pub enum Goal {
    /// The first of these that is there.
    Image(Vec<Wanted>),
    /// The first of these that is there. An empty one is any text.
    Text {
        patterns: Vec<String>,
        match_case: bool,
    },
    /// The first of these that is there.
    Pixel(Vec<Color>),
}

#[derive(Debug, PartialEq)]
pub struct Color {
    /// Red, green and blue.
    pub parts: [u8; 3],
    pub tolerance: f64,
}

#[derive(Debug, PartialEq)]
pub struct Wanted {
    pub file: PathBuf,
    pub tolerance: f64,
}

#[derive(Debug, PartialEq)]
pub struct Region {
    pub from: Origin,
    pub area: Rect,
}

#[derive(Debug, PartialEq)]
pub enum Origin {
    /// The active one.
    Window,
    Desktop,
    Screen(String),
    Picture,
}

/// Names and values, each to be used once, except for those that can be there again.
struct Options(Vec<(String, Option<String>)>);

impl Options {
    const FLAGS: [&str; 2] = ["--closest", "--match-case"];
    const AGAIN: [&str; 4] = ["--image", "--tolerance", "--text", "--color"];

    fn new(arguments: &[String]) -> Result<Self> {
        let mut options: Vec<(String, Option<String>)> = Vec::new();
        let mut arguments = arguments.iter();
        while let Some(name) = arguments.next() {
            if !name.starts_with("--") {
                return Err(format!("{name} isn't an option"));
            }
            if !Self::AGAIN.contains(&name.as_str())
                && options.iter().any(|(other, _)| other == name)
            {
                return Err(format!("{name} is there twice"));
            }
            let value = if Self::FLAGS.contains(&name.as_str()) {
                None
            } else {
                Some(arguments.next().ok_or(format!("{name} needs a value"))?)
            };
            options.push((name.clone(), value.cloned()));
        }
        Ok(Self(options))
    }

    fn take(&mut self, name: &str) -> Option<String> {
        let index = self.0.iter().position(|(other, _)| other == name)?;
        self.0.remove(index).1
    }

    fn take_all(&mut self, name: &str) -> Vec<String> {
        std::iter::from_fn(|| self.take(name)).collect()
    }

    fn has(&self, name: &str) -> bool {
        self.0.iter().any(|(other, _)| other == name)
    }

    fn flag(&mut self, name: &str) -> bool {
        let count = self.0.len();
        self.0.retain(|(other, _)| other != name);
        self.0.len() < count
    }

    fn finish(self) -> Result<()> {
        match self.0.first() {
            None => Ok(()),
            Some((name, _)) => Err(format!("{name} can't be used here")),
        }
    }
}

pub fn parse(arguments: &[String]) -> Result<Command> {
    let (name, rest) = arguments.split_first().ok_or("There is no command")?;
    match (name.as_str(), rest) {
        ("run", [space, version]) => return Ok(Command::Run(space.clone(), version.clone())),
        ("run", _) => return Err("run needs a space and the version of its script".to_string()),
        ("stop", [space]) => return Ok(Command::Stop(space.clone())),
        ("stop", _) => return Err("stop needs a space".to_string()),
        ("panic", []) => return Ok(Command::Suspend),
        ("resume", []) => return Ok(Command::Resume),
        ("status", []) => return Ok(Command::Status),
        ("watch", []) => return Ok(Command::Watch),
        ("log", [space]) => return Ok(Command::Log(space.clone())),
        ("more", [space, line]) => {
            let line = line.parse().map_err(|_| format!("{line} isn't a line"))?;
            return Ok(Command::More(space.clone(), line));
        }
        ("more", _) => return Err("more needs a space and the number of a line".to_string()),
        ("clear", [space]) => return Ok(Command::Clear(space.clone())),
        ("values", [space]) => return Ok(Command::Values(space.clone())),
        ("dump", [space]) => return Ok(Command::Dump(space.clone())),
        ("log" | "clear" | "values" | "dump", _) => return Err(format!("{name} needs a space")),
        _ => {}
    }
    let mut options = Options::new(rest)?;
    let goal = match name.as_str() {
        "quit" => {
            options.finish()?;
            return Ok(Command::Quit);
        }
        "find-image" => Goal::Image(
            with_tolerances(&mut options, "--image")?
                .into_iter()
                .map(|(file, tolerance)| Wanted {
                    file: file.into(),
                    tolerance,
                })
                .collect(),
        ),
        "find-pixel" => Goal::Pixel(
            with_tolerances(&mut options, "--color")?
                .into_iter()
                .map(|(color, tolerance)| {
                    let parts = parse_color(&color).ok_or(format!("{color} isn't a color"))?;
                    Ok(Color { parts, tolerance })
                })
                .collect::<Result<_>>()?,
        ),
        "read-text" => Goal::Text {
            patterns: match options.take_all("--text") {
                none if none.is_empty() => vec![String::new()],
                patterns => patterns,
            },
            match_case: options.flag("--match-case"),
        },
        _ => return Err(format!("There is no command {name}")),
    };
    let every = options
        .take("--every")
        .map(|value| match value.parse() {
            Ok(ms @ 1..) => Ok(Duration::from_millis(ms)),
            _ => Err(format!("{value} isn't a time between looks")),
        })
        .transpose()?;
    if every.is_some() && options.has("--wait") {
        return Err("--every and --wait can't be used together".to_string());
    }
    let search = Search {
        goal,
        every,
        closest: options.flag("--closest"),
        way: match options.take("--capture").as_deref() {
            None | Some("standard") => Way::Standard,
            Some("duplication") => Way::Duplication,
            Some(other) => return Err(format!("There is no way to capture called {other}")),
        },
        region: options
            .take("--region")
            .map(|region| parse_region(&region))
            .transpose()?,
        wait: match options.take("--wait") {
            None => Some(Duration::ZERO),
            Some(value) => match value.parse::<i64>() {
                Ok(-1) => None,
                Ok(ms @ 0..) => Some(Duration::from_millis(ms as u64)),
                _ => return Err(format!("{value} isn't a time to wait")),
            },
        },
        picture: options.take("--in").map(PathBuf::from),
        keep: options
            .take("--keep")
            .map(|keep| {
                let (space, flow) = keep.rsplit_once(':')?;
                Some((space.to_string(), flow.parse().ok()?))
            })
            .map(|keep| keep.ok_or("--keep needs a space and a flow, like a:1"))
            .transpose()?,
    };
    options.finish()?;
    let is_picture = search
        .region
        .as_ref()
        .map(|region| region.from == Origin::Picture);
    if is_picture.is_some_and(|is_picture| is_picture != search.picture.is_some()) {
        return Err("--in and a region from picture belong together".to_string());
    }
    Ok(Command::Search(search))
}

/// Each of these with the tolerance that has the same place.
fn with_tolerances(options: &mut Options, name: &str) -> Result<Vec<(String, f64)>> {
    let (values, tolerances) = (options.take_all(name), options.take_all("--tolerance"));
    if values.is_empty() {
        return Err(format!("{name} is missing"));
    }
    if !tolerances.is_empty() && tolerances.len() != values.len() {
        return Err(format!(
            "Every {name} needs its own --tolerance, or none of them"
        ));
    }
    let mut tolerances = tolerances.into_iter();
    values
        .into_iter()
        .map(|value| {
            let tolerance = match tolerances.next() {
                Some(tolerance) => tolerance
                    .parse()
                    .ok()
                    .filter(|number| (0.0..=100.0).contains(number))
                    .ok_or(format!("The tolerance {tolerance} isn't from 0 to 100"))?,
                None => 10.0,
            };
            Ok((value, tolerance))
        })
        .collect()
}

/// `#ff8800`
fn parse_color(color: &str) -> Option<[u8; 3]> {
    let digits = color.strip_prefix('#').filter(|digits| {
        digits.len() == 6 && digits.chars().all(|digit| digit.is_ascii_hexdigit())
    })?;
    let [_, red, green, blue] = u32::from_str_radix(digits, 16).ok()?.to_be_bytes();
    Some([red, green, blue])
}

/// The name of a screen can have a colon in it, so the numbers are after the last one.
fn parse_region(region: &str) -> Result<Region> {
    let wrong = || format!("{region} isn't a region like screen:main,0,0,100,50");
    // `screen:main,1,2,3,4`, `window:1,2,3,4` or `window,1,2,3,4`.
    let mut parts = region.rsplitn(5, ',');
    let mut number = || parts.next()?.trim().parse::<i32>().ok();
    let (Some(bottom), Some(right), Some(top)) = (number(), number(), number()) else {
        return Err(wrong());
    };
    let rest = parts.next().ok_or_else(wrong)?;
    let (from, left) = match parts.next() {
        Some(from) => (from, rest),
        None => rest.rsplit_once(':').ok_or_else(wrong)?,
    };
    let left = left.trim().parse().map_err(|_| wrong())?;
    let from = match from {
        "window" => Origin::Window,
        "desktop" => Origin::Desktop,
        "picture" => Origin::Picture,
        _ => match from.strip_prefix("screen:") {
            Some(name) if !name.is_empty() => Origin::Screen(name.to_string()),
            _ => return Err(wrong()),
        },
    };
    let area = Rect {
        left,
        top,
        right,
        bottom,
    };
    if area.width() <= 0 || area.height() <= 0 {
        return Err(format!("The region {region} is empty"));
    }
    Ok(Region { from, area })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(line: &str) -> Result<Command> {
        parse(&line.split(' ').map(String::from).collect::<Vec<_>>())
    }

    fn search(line: &str) -> Search {
        match parsed(line) {
            Ok(Command::Search(search)) => search,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn reads_the_example_of_the_docs() {
        let search = search(
            "find-image --image base.png --region screen:main,330,130,630,340 --tolerance 12.5 --wait 2000",
        );
        assert_eq!(
            search,
            Search {
                goal: Goal::Image(vec![Wanted {
                    file: "base.png".into(),
                    tolerance: 12.5
                }]),
                every: None,
                closest: false,
                way: Way::Standard,
                region: Some(Region {
                    from: Origin::Screen("main".to_string()),
                    area: Rect {
                        left: 330,
                        top: 130,
                        right: 630,
                        bottom: 340
                    }
                }),
                wait: Some(Duration::from_secs(2)),
                picture: None,
                keep: None,
            }
        );
    }

    #[test]
    fn reads_every_origin() {
        for (region, from) in [
            ("window:-5,0,10,10", Origin::Window),
            ("desktop,-5,0,10,10", Origin::Desktop),
            (
                "screen:DELL: 2,-5,0,10,10",
                Origin::Screen("DELL: 2".to_string()),
            ),
            ("screen:A,B,-5,0,10,10", Origin::Screen("A,B".to_string())),
        ] {
            let found = parse_region(region).unwrap();
            assert_eq!((found.from, found.area.left), (from, -5), "{region}");
        }
    }

    #[test]
    fn waits_once_forever_or_for_a_while() {
        assert_eq!(search("read-text").wait, Some(Duration::ZERO));
        assert_eq!(search("read-text --wait -1").wait, None);
        assert!(parsed("read-text --wait -2").is_err());
    }

    #[test]
    fn keeps_a_picture_for_a_flow() {
        assert_eq!(
            search("read-text --keep space-1:12").keep,
            Some(("space-1".to_string(), 12))
        );
        assert_eq!(
            parsed("more space-1 7"),
            Ok(Command::More("space-1".to_string(), 7))
        );
    }

    #[test]
    fn reads_colors_and_how_to_look() {
        let search = search(
            "find-pixel --color #ff8800 --tolerance 5 --color #0A0b0c --tolerance 0 --every 100 --capture duplication",
        );
        let color = |parts, tolerance| Color { parts, tolerance };
        assert_eq!(
            search.goal,
            Goal::Pixel(vec![color([255, 136, 0], 5.0), color([10, 11, 12], 0.0)])
        );
        assert_eq!(search.every, Some(Duration::from_millis(100)));
        assert_eq!(search.way, Way::Duplication);
    }

    #[test]
    fn refuses_what_it_does_not_know() {
        for line in [
            "dance",
            "find-image",
            "find-image --image",
            "find-image --image a --image b --tolerance 5",
            "find-image --image a --closest --closest",
            "find-image --image a --tolerance 101",
            "find-image --image a --tolerance NaN",
            "find-image --image a --match-case",
            "find-pixel",
            "find-pixel --color red",
            "find-pixel --color #ff88",
            "find-pixel --color #ff880é",
            "find-pixel --color #ff8800 --tolerance 101",
            "find-image --image a --every 0",
            "find-image --image a --every 100 --wait 5",
            "find-image --image a --capture fast",
            "read-text extra",
            "read-text --region window:0,0,0,10",
            "read-text --region nowhere:0,0,10,10",
            "read-text --region window:0,0,10",
            "read-text --region picture:0,0,10,10",
            "read-text --in a.png --region window:0,0,10,10",
            "quit --wait 5",
            "run space",
            "stop",
            "values",
            "dump",
            "more a",
            "more a b",
            "read-text --keep a",
            "read-text --keep a:b",
            "status now",
        ] {
            assert!(parsed(line).is_err(), "{line}");
        }
    }
}
