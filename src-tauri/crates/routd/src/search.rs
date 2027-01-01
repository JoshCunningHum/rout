//! Finding an image or text, once or until it's there.

use crate::{
    answer::Answer,
    command::{Goal, Origin, Result, Search},
    pictures::Taken,
};
use detect::{
    Area, Picture, image,
    text::{self, Memory, Reader},
};
use screen::{Rect, Screen};
use std::{
    path::Path,
    sync::Mutex,
    thread::sleep,
    time::{Duration, Instant},
};
use xcap::image::{ImageReader, RgbaImage};

static FINDER: &[u8] = include_bytes!("../models/PP-OCRv6_det_tiny.onnx");
static READER: &[u8] = include_bytes!("../models/en_PP-OCRv5_rec_mobile.onnx");

/// The shortest time from one look to the next. A screen rarely changes more often.
const PACE: Duration = Duration::from_millis(16);
/// The longest rest after a look.
const LONGEST_REST: Duration = Duration::from_millis(250);
/// While the focus moves from one window to another, none has it for a moment.
const FOCUS_TIME: Duration = Duration::from_millis(200);

/// What searches share.
#[derive(Default)]
pub struct Tools {
    /// Loaded when text is read for the first time.
    reader: Mutex<Option<Reader>>,
}

/// Where the pictures come from.
pub trait Eyes {
    /// The picture of the search's region, and how far its corner is from the origin of that region.
    fn look(&mut self) -> Result<(Picture, (i32, i32))>;
}

/// How long to rest after a look that took this long: just as long, so that waiting leaves half of the time to others. In a
/// game every picture is new, and reading text takes a while. `left` is how long the search still goes on.
fn rest_after(took: Duration, left: Option<Duration>) -> Duration {
    let rest = took.min(LONGEST_REST).max(PACE.saturating_sub(took));
    left.map_or(rest, |left| rest.min(left))
}

/// `is_gone` says whether nobody waits for the answer anymore.
pub fn run(
    search: &Search,
    tools: &Tools,
    eyes: &mut impl Eyes,
    mut is_gone: impl FnMut() -> bool,
) -> Result<(Answer, Taken)> {
    let start = Instant::now();
    let goal = Prepared::new(&search.goal)?;
    let mut memory = Memory::default();
    let mut last: Option<(Picture, (i32, i32))> = None;
    let mut answer = Answer::found(false);
    let mut place = None;
    loop {
        let round = Instant::now();
        let look = eyes.look()?;
        // The same picture gives the same answer.
        if last.as_ref() != Some(&look) {
            let (found, area) = goal.search(&look.0, look.1, tools, &mut memory)?;
            answer = found.with("ms", round.elapsed().as_millis());
            place = area;
            last = Some(look);
        }
        let is_found = answer.code == 0;
        let is_over = search.wait.is_some_and(|wait| start.elapsed() >= wait);
        if (is_found || is_over || is_gone())
            && let Some((picture, _)) = last
        {
            let taken = Taken {
                picture,
                area: place.filter(|_| is_found),
                targets: if is_found {
                    Vec::new()
                } else {
                    goal.into_targets()
                },
                at: None,
                from: None,
            };
            return Ok((answer, taken));
        }
        let left = search.wait.map(|wait| wait.saturating_sub(start.elapsed()));
        sleep(rest_after(round.elapsed(), left));
    }
}

/// A goal with its files loaded and its patterns checked.
enum Prepared {
    Image {
        /// Each with its tolerance.
        targets: Vec<(Picture, f64)>,
        closest: bool,
    },
    /// None is any text.
    Text(Vec<Option<text::Pattern>>),
}

impl Prepared {
    fn new(goal: &Goal) -> Result<Self> {
        Ok(match goal {
            Goal::Image { images, closest } => Self::Image {
                targets: images
                    .iter()
                    .map(|wanted| Ok((load(&wanted.file)?, wanted.tolerance)))
                    .collect::<Result<_>>()?,
                closest: *closest,
            },
            Goal::Text {
                patterns,
                match_case,
            } => Self::Text(
                patterns
                    .iter()
                    .map(|pattern| {
                        (!pattern.is_empty())
                            .then(|| text::pattern(pattern, *match_case))
                            .transpose()
                    })
                    .collect::<Result<_>>()?,
            ),
        })
    }

    fn into_targets(self) -> Vec<Picture> {
        match self {
            Self::Image { targets, .. } => targets.into_iter().map(|(target, _)| target).collect(),
            Self::Text(_) => Vec::new(),
        }
    }

    /// Everything in the same picture, from first to last. Also gives where it is in the picture.
    fn search(
        &self,
        picture: &Picture,
        corner: (i32, i32),
        tools: &Tools,
        memory: &mut Memory,
    ) -> Result<(Answer, Option<Area>)> {
        match self {
            Self::Image { targets, closest } => {
                let too_large = targets.iter().position(|(target, _)| {
                    target.width() > picture.width() || target.height() > picture.height()
                });
                if let Some(index) = too_large {
                    let name = match targets.len() {
                        1 => "The image".to_string(),
                        _ => format!("Image {}", index + 1),
                    };
                    return Err(format!("{name} is larger than the region to look in"));
                }
                let mut best: Option<(usize, image::Match)> = None;
                for (index, (target, tolerance)) in targets.iter().enumerate() {
                    let limit = if *closest { 100.0 } else { *tolerance };
                    let Some(here) = image::find(picture, target, limit) else {
                        continue;
                    };
                    let is_found = here.score >= 100.0 - tolerance;
                    if is_found
                        || best
                            .as_ref()
                            .is_none_or(|(_, best)| here.score > best.score)
                    {
                        best = Some((index, here));
                    }
                    if is_found {
                        break;
                    }
                }
                let Some((index, best)) = best else {
                    return Ok((Answer::found(false), None));
                };
                let (target, tolerance) = &targets[index];
                let area = Area {
                    left: best.left,
                    top: best.top,
                    width: target.width(),
                    height: target.height(),
                };
                let is_found = best.score >= 100.0 - tolerance;
                // Rounded down, so that it never looks closer than it is.
                let score = format!("{:.1}", (best.score * 10.0).floor() / 10.0);
                let answer = with_place(Answer::found(is_found), area, corner);
                Ok((answer.with("score", score).with("which", index), Some(area)))
            }
            Self::Text(patterns) => {
                let mut reader = tools
                    .reader
                    .lock()
                    .map_err(|_| "Reading text failed before")?;
                let reader = match &mut *reader {
                    Some(reader) => reader,
                    empty => empty.insert(Reader::new(FINDER, READER)?),
                };
                let lines = reader.read_again(picture, memory)?;
                let mut found = None;
                for (index, pattern) in patterns.iter().enumerate() {
                    let here = match pattern {
                        Some(pattern) => text::find(&lines, pattern)?,
                        None => text::all(&lines),
                    };
                    if let Some(here) = here {
                        found = Some((index, here));
                        break;
                    }
                }
                let area = found.as_ref().map(|(_, found)| found.area);
                let answer = match found {
                    Some((index, found)) => with_place(Answer::found(true), found.area, corner)
                        .with("match", found.text)
                        .with("which", index),
                    None => Answer::found(false),
                };
                Ok((answer.with("text", text::join(&lines)), area))
            }
        }
    }
}

/// The center, and the size around it.
fn with_place(answer: Answer, area: Area, corner: (i32, i32)) -> Answer {
    answer
        .with("x", corner.0 + (area.left + area.width / 2) as i32)
        .with("y", corner.1 + (area.top + area.height / 2) as i32)
        .with("width", area.width)
        .with("height", area.height)
}

fn load(file: &Path) -> Result<Picture> {
    let wrong = |error: String| format!("{} can't be opened: {error}", file.display());
    let picture = ImageReader::open(file)
        .map_err(|error| wrong(error.to_string()))?
        .with_guessed_format()
        .map_err(|error| wrong(error.to_string()))?
        .decode()
        .map_err(|error| wrong(error.to_string()))?;
    from_image(picture.into_rgba8())
}

fn from_image(image: RgbaImage) -> Result<Picture> {
    let (width, height) = image.dimensions();
    Picture::new(width as usize, height as usize, image.into_raw())
        .ok_or_else(|| "There is nothing in the picture".to_string())
}

/// Looks in a file. It never changes, so there's no use in waiting.
pub struct File(Picture, (i32, i32));

impl File {
    pub fn new(file: &Path, search: &Search) -> Result<Self> {
        let picture = load(file)?;
        let Some(region) = &search.region else {
            return Ok(Self(picture, (0, 0)));
        };
        let whole = Rect {
            left: 0,
            top: 0,
            right: picture.width() as i32,
            bottom: picture.height() as i32,
        };
        let area = region
            .area
            .shared(&whole)
            .ok_or("The region isn't in the picture")?;
        let cut = picture.cut(Area {
            left: area.left as usize,
            top: area.top as usize,
            width: area.width() as usize,
            height: area.height() as usize,
        });
        Ok(Self(
            cut.ok_or("The region isn't in the picture")?,
            (area.left, area.top),
        ))
    }
}

impl Eyes for File {
    fn look(&mut self) -> Result<(Picture, (i32, i32))> {
        Ok((self.0.clone(), self.1))
    }
}

/// The part of an area that is on the screens, and where its corner is on the desktop.
pub fn capture(area: Rect) -> Result<(Picture, (i32, i32))> {
    let screens = screen::screens()?;
    let area = on_screens(&screens, &area)?;
    let picture = from_image(screen::capture(&screens, area)?)?;
    Ok((picture, (area.left, area.top)))
}

/// Only what is on a screen, which also keeps a huge region from taking all memory.
fn on_screens(screens: &[Screen], area: &Rect) -> Result<Rect> {
    screens
        .iter()
        .filter_map(|screen| screen.area.shared(area))
        .reduce(|a, b| Rect {
            left: a.left.min(b.left),
            top: a.top.min(b.top),
            right: a.right.max(b.right),
            bottom: a.bottom.max(b.bottom),
        })
        .ok_or("The region isn't on any screen".to_string())
}

/// Tries again for this long, and then gives what went wrong.
fn until<Found>(time: Duration, mut attempt: impl FnMut() -> Result<Found>) -> Result<Found> {
    let start = Instant::now();
    loop {
        match attempt() {
            Err(_) if start.elapsed() < time => sleep(PACE),
            result => return result,
        }
    }
}

/// Looks at the screens as they are now.
pub struct Live<'a> {
    pub screens: Vec<Screen>,
    pub search: &'a Search,
}

impl Eyes for Live<'_> {
    fn look(&mut self) -> Result<(Picture, (i32, i32))> {
        let named = |name: &str| {
            self.screens
                .iter()
                .find(|screen| screen.name == name)
                .map(|screen| screen.area)
                .ok_or(format!("There is no screen {name}"))
        };
        let (origin, area) = match &self.search.region {
            None => {
                let main = named("main")?;
                (main, main)
            }
            Some(region) => {
                let origin = match &region.from {
                    // Each time again, since it can move.
                    Origin::Window => until(FOCUS_TIME, || screen::active_window(&self.screens))?,
                    Origin::Screen(name) => named(name)?,
                    Origin::Desktop | Origin::Picture => Rect {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    },
                };
                (origin, region.area.moved(origin.left, origin.top))
            }
        };
        let area = on_screens(&self.screens, &area)?;
        let picture = from_image(screen::capture(&self.screens, area)?)?;
        Ok((picture, (area.left - origin.left, area.top - origin.top)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Command, parse};

    fn run(
        search: &Search,
        tools: &Tools,
        eyes: &mut impl Eyes,
        is_gone: impl FnMut() -> bool,
    ) -> Result<Answer> {
        super::run(search, tools, eyes, is_gone).map(|(answer, _)| answer)
    }

    /// Shows pictures one after the other, and stays at the last.
    struct Film {
        pictures: Vec<Picture>,
        looks: usize,
    }

    impl Eyes for Film {
        fn look(&mut self) -> Result<(Picture, (i32, i32))> {
            let picture = &self.pictures[self.looks.min(self.pictures.len() - 1)];
            self.looks += 1;
            Ok((picture.clone(), (100, -50)))
        }
    }

    fn fixture(name: &str) -> String {
        format!("{}/tests/{name}", env!("CARGO_MANIFEST_DIR"))
    }

    fn search(line: &str) -> Search {
        let arguments: Vec<_> = line
            .split(' ')
            .map(|part| part.replace("FIXTURES/", &fixture("")))
            .collect();
        match parse(&arguments) {
            Ok(Command::Search(search)) => search,
            other => panic!("{other:?}"),
        }
    }

    fn plain() -> Picture {
        Picture::new(400, 150, vec![40; 400 * 150 * 4]).unwrap()
    }

    fn game() -> Picture {
        load(Path::new(&fixture("game.png"))).unwrap()
    }

    fn film(pictures: Vec<Picture>) -> Film {
        Film { pictures, looks: 0 }
    }

    #[test]
    fn keeps_looking_until_it_is_there() {
        let search = search("find-image --image FIXTURES/button.png --wait 5000");
        let mut film = film(vec![plain(), plain(), plain(), game()]);
        let answer = run(&search, &Tools::default(), &mut film, || false).unwrap();
        assert_eq!(answer.code, 0, "{}", answer.text());
        assert_eq!(film.looks, 4);
        // Measured from the origin of the region, not from the corner of the picture.
        assert!(
            answer.text().starts_with("found=1\nx=360\ny=60\n"),
            "{}",
            answer.text()
        );
        assert!(answer.text().contains("score=100.0\n"));
    }

    #[test]
    fn stops_when_time_is_up_or_nobody_waits() {
        let tools = Tools::default();
        let short = search("find-image --image FIXTURES/button.png --wait 60");
        let start = Instant::now();
        let mut screen = film(vec![plain()]);
        assert_eq!(run(&short, &tools, &mut screen, || false).unwrap().code, 1);
        assert!(start.elapsed() >= Duration::from_millis(60));

        let forever = search("find-image --image FIXTURES/button.png --wait -1");
        let mut asked = 0;
        let mut screen = film(vec![plain()]);
        let answer = run(&forever, &tools, &mut screen, || {
            asked += 1;
            asked == 3
        });
        assert_eq!((answer.unwrap().code, screen.looks), (1, 3));
    }

    #[test]
    fn rests_as_long_as_it_looked() {
        let ms = Duration::from_millis;
        assert_eq!(rest_after(ms(1), None), ms(15));
        assert_eq!(rest_after(ms(10), None), ms(10));
        assert_eq!(rest_after(ms(80), None), ms(80));
        assert_eq!(rest_after(ms(900), None), ms(250));
        assert_eq!(rest_after(ms(80), Some(ms(5))), ms(5));
    }

    #[test]
    fn a_slow_look_still_ends_on_time() {
        struct Slow(Film);
        impl Eyes for Slow {
            fn look(&mut self) -> Result<(Picture, (i32, i32))> {
                sleep(Duration::from_millis(40));
                self.0.look()
            }
        }
        let search = search("find-image --image FIXTURES/button.png --wait 400");
        let mut eyes = Slow(film(vec![plain()]));
        let start = Instant::now();
        let answer = run(&search, &Tools::default(), &mut eyes, || false).unwrap();
        assert_eq!(answer.code, 1);
        assert!(start.elapsed() >= Duration::from_millis(400));
        // Without a rest, it would be ten.
        assert!((2..=7).contains(&eyes.0.looks), "{} looks", eyes.0.looks);
    }

    #[test]
    fn gives_the_picture_it_looked_at() {
        let tools = Tools::default();
        let search = search("find-image --image FIXTURES/button.png");
        let (_, found) = super::run(&search, &tools, &mut film(vec![game()]), || false).unwrap();
        assert_eq!(found.picture, game());
        // Without what it's measured from.
        let area = found.area.unwrap();
        assert_eq!(area.left + area.width / 2, 260);
        assert!(found.targets.is_empty());

        let (_, missed) = super::run(&search, &tools, &mut film(vec![plain()]), || false).unwrap();
        assert_eq!((missed.picture, missed.area), (plain(), None));
        assert_eq!(missed.targets.len(), 1);
    }

    #[test]
    fn finds_the_first_of_several_images() {
        let tools = Tools::default();
        let which = |line: &str| {
            let answer = run(&search(line), &tools, &mut film(vec![game()]), || false).unwrap();
            let text = answer.text();
            let which = text.lines().find_map(|line| line.strip_prefix("which="));
            (answer.code, which.map(str::to_string))
        };
        let button = "--image FIXTURES/button.png";
        // The picture of the whole screen is on it too, and nothing like the other one is.
        let other = "--image FIXTURES/other.png";
        let game = "--image FIXTURES/game.png";
        let first = (0, Some("0".to_string()));
        let second = (0, Some("1".to_string()));
        assert_eq!(which(&format!("find-image {button} {game}")), first);
        assert_eq!(which(&format!("find-image {game} {button}")), first);
        assert_eq!(which(&format!("find-image {other} {button}")), second);
        assert_eq!(which(&format!("find-image {other}")), (1, None));
        assert_eq!(
            which(&format!(
                "find-image {other} --tolerance 100 {button} --tolerance 0"
            )),
            first
        );
        assert_eq!(which(&format!("find-image {other} --closest")).0, 1);
    }

    #[test]
    fn finds_the_first_of_several_texts() {
        let tools = Tools::default();
        let arguments = |patterns: &[&str]| {
            let mut arguments = vec!["read-text".to_string()];
            for pattern in patterns {
                arguments.extend(["--text".to_string(), pattern.to_string()]);
            }
            arguments
        };
        for (patterns, which) in [
            (&["HP", "Gold"][..], "which=0\n"),
            (&["nothing", "Gold", "HP"], "which=1\n"),
            (&["nothing", ""], "which=1\n"),
            (&["nothing", "neither"], "found=0\n"),
        ] {
            let Ok(Command::Search(search)) = parse(&arguments(patterns)) else {
                panic!("{patterns:?}");
            };
            let answer = run(&search, &tools, &mut film(vec![game()]), || false).unwrap();
            assert!(answer.text().contains(which), "{}", answer.text());
        }
    }

    #[test]
    fn waits_for_the_focus() {
        let mut tries = 0;
        let mut attempt = || {
            tries += 1;
            if tries < 3 {
                Err("not yet".to_string())
            } else {
                Ok(tries)
            }
        };
        assert_eq!(until(Duration::from_secs(5), &mut attempt), Ok(3));
        let never = until(Duration::ZERO, || Err::<(), _>("never".to_string()));
        assert_eq!(never, Err("never".to_string()));
    }

    #[test]
    fn says_what_is_closest() {
        let search = search("find-image --image FIXTURES/button.png --closest");
        let answer = run(&search, &Tools::default(), &mut film(vec![plain()]), || {
            false
        })
        .unwrap();
        assert_eq!(answer.code, 1);
        assert!(answer.text().contains("score="), "{}", answer.text());
    }

    #[test]
    fn reads_text_and_finds_a_part_of_it() {
        let tools = Tools::default();
        let read =
            |line: &str| run(&search(line), &tools, &mut film(vec![game()]), || false).unwrap();
        let answer = read("read-text --text gold:\\s*[\\d,]+");
        assert_eq!(answer.code, 0, "{}", answer.text());
        assert!(
            answer.text().contains("match=Gold: 1,250\n"),
            "{}",
            answer.text()
        );
        assert!(
            answer.text().contains("text=Gold: 1,250\\nHP 87/100"),
            "{}",
            answer.text()
        );
        assert_eq!(read("read-text --text gold --match-case").code, 1);
        assert_eq!(read("read-text").code, 0);
    }

    #[test]
    fn looks_only_in_the_region_of_a_file() {
        let line = "read-text --in FIXTURES/game.png --region picture:0,55,220,110";
        let search = search(line);
        let mut file = File::new(search.picture.as_ref().unwrap(), &search).unwrap();
        let answer = run(&search, &Tools::default(), &mut file, || false).unwrap();
        assert!(
            answer.text().contains("text=HP 87/100\n"),
            "{}",
            answer.text()
        );
    }

    #[test]
    fn explains_what_is_wrong() {
        let tools = Tools::default();
        let small = Picture::new(5, 5, vec![0; 100]).unwrap();
        for (line, error) in [
            (
                "find-image --image nowhere.png",
                "nowhere.png can't be opened",
            ),
            (
                "find-image --image FIXTURES/button.png",
                "larger than the region",
            ),
            ("read-text --text (", "pattern can't be used"),
        ] {
            let answer = run(
                &search(line),
                &tools,
                &mut film(vec![small.clone()]),
                || false,
            );
            assert!(answer.unwrap_err().contains(error), "{line}");
        }
    }
}
