//! Finding an image, text or color: once, until it's there, or again and again.

use crate::{
    answer::Answer,
    command::{Goal, Origin, Result, Search},
    pictures::Taken,
};
use detect::{
    Area, Picture, image, pixel,
    text::{self, Memory, Reader},
};
use screen::{Rect, Screen, Way};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    thread::sleep,
    time::{Duration, Instant, SystemTime},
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

/// How long the list of screens is used again, when the system can say whether it changed and when it can't.
const SCREENS_TIME: Duration = Duration::from_secs(30);
const SCREENS_TIME_BLIND: Duration = Duration::from_secs(1);
/// More pictures than any space looks for. When there are more, all of them are loaded again.
const MOST_LOADED: usize = 200;

/// What searches share.
#[derive(Default)]
pub struct Tools {
    /// Loaded when text is read for the first time.
    reader: Mutex<Option<Reader>>,
    /// What to look for, by file.
    loaded: Mutex<HashMap<PathBuf, Loaded>>,
    screens: Mutex<Option<Known>>,
}

struct Loaded {
    changed: SystemTime,
    size: u64,
    picture: Arc<Picture>,
}

struct Known {
    at: Instant,
    layout: Option<[i32; 7]>,
    screens: Arc<Vec<Screen>>,
}

impl Tools {
    /// Only read again when the file changed.
    fn load(&self, file: &Path) -> Result<Arc<Picture>> {
        let about = std::fs::metadata(file).and_then(|about| Ok((about.modified()?, about.len())));
        // Opening it says what is wrong.
        let Ok((changed, size)) = about else {
            return load(file).map(Arc::new);
        };
        let lock = || self.loaded.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(known) = lock().get(file)
            && (known.changed, known.size) == (changed, size)
        {
            return Ok(Arc::clone(&known.picture));
        }
        let picture = Arc::new(load(file)?);
        let mut loaded = lock();
        if loaded.len() >= MOST_LOADED {
            loaded.clear();
        }
        let known = Loaded {
            changed,
            size,
            picture: Arc::clone(&picture),
        };
        loaded.insert(file.to_path_buf(), known);
        Ok(picture)
    }

    /// Asking for the screens takes longer than a small capture, so it's only done again when they can have changed.
    pub fn screens(&self, ask: impl FnOnce() -> Result<Vec<Screen>>) -> Result<Arc<Vec<Screen>>> {
        let layout = screen::layout();
        let most = layout.map_or(SCREENS_TIME_BLIND, |_| SCREENS_TIME);
        let lock = || self.screens.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(known) = &*lock()
            && known.layout == layout
            && known.at.elapsed() < most
        {
            return Ok(Arc::clone(&known.screens));
        }
        let screens = Arc::new(ask()?);
        *lock() = Some(Known {
            at: Instant::now(),
            layout,
            screens: Arc::clone(&screens),
        });
        Ok(screens)
    }

    /// After a picture that didn't work.
    fn forget_screens(&self) {
        *self.screens.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

/// One look at the region of a search.
#[derive(Clone)]
pub struct View {
    pub picture: Picture,
    /// How far the corner of the picture is from the origin of the region.
    corner: (i32, i32),
    /// Nothing for a file.
    capture: Option<Capture>,
}

#[derive(Clone)]
struct Capture {
    way: Way,
    took: Duration,
    /// Why the standard way was used instead.
    instead: Option<String>,
}

impl View {
    /// The same picture gives the same answer.
    fn shows_the_same(&self, other: &Self) -> bool {
        self.corner == other.corner && self.picture == other.picture
    }
}

/// Where the pictures come from.
pub trait Eyes {
    fn look(&mut self) -> Result<View>;
}

/// How long to rest after a look that took this long: just as long, so that waiting leaves half of the time to others. In a
/// game every picture is new, and reading text takes a while. Looks start at least `pace` after each other.
fn rest_after(took: Duration, pace: Duration) -> Duration {
    took.min(LONGEST_REST).max(pace.saturating_sub(took))
}

/// A search that goes on, with what it saw last.
struct Looker<'a> {
    goal: Prepared,
    closest: bool,
    tools: &'a Tools,
    memory: Memory,
    last: Option<View>,
    answer: Answer,
    place: Option<Area>,
}

impl<'a> Looker<'a> {
    fn new(search: &Search, tools: &'a Tools) -> Result<Self> {
        Ok(Self {
            goal: Prepared::new(&search.goal, tools)?,
            closest: search.closest,
            tools,
            memory: Memory::default(),
            last: None,
            answer: Answer::found(false),
            place: None,
        })
    }

    fn look(&mut self, eyes: &mut impl Eyes) -> Result<()> {
        let start = Instant::now();
        let view = eyes.look()?;
        let is_known = self
            .last
            .as_ref()
            .is_some_and(|last| last.shows_the_same(&view));
        if !is_known {
            self.last = None;
            let (answer, place) = self.goal.search(
                &view.picture,
                view.corner,
                self.closest,
                self.tools,
                &mut self.memory,
            )?;
            self.answer = answer.with("ms", start.elapsed().as_millis());
            self.place = place;
        }
        self.last = Some(view);
        Ok(())
    }

    fn answer(&self) -> Answer {
        let answer = self.answer.clone();
        let Some(capture) = self.last.as_ref().and_then(|view| view.capture.as_ref()) else {
            return answer;
        };
        let way = match (capture.way, &capture.instead) {
            (Way::Duplication, None) => "duplication",
            _ => "standard",
        };
        let ms = format!("{:.1}", capture.took.as_secs_f64() * 1000.0);
        let answer = answer.with("capture", way).with("capturems", ms);
        match &capture.instead {
            Some(reason) => answer.with("instead", reason),
            None => answer,
        }
    }
}

/// `is_gone` says whether nobody waits for the answer anymore.
pub fn run(
    search: &Search,
    tools: &Tools,
    eyes: &mut impl Eyes,
    mut is_gone: impl FnMut() -> bool,
) -> Result<(Answer, Taken)> {
    let start = Instant::now();
    let mut looker = Looker::new(search, tools)?;
    loop {
        let round = Instant::now();
        looker.look(eyes)?;
        let is_found = looker.answer.code == 0;
        let is_over = search.wait.is_some_and(|wait| start.elapsed() >= wait);
        if is_found || is_over || is_gone() {
            let answer = looker.answer();
            let Some(View { picture, .. }) = looker.last else {
                return Err("There is no picture".to_string());
            };
            let taken = Taken {
                picture,
                area: looker.place.filter(|_| is_found),
                targets: if is_found {
                    Vec::new()
                } else {
                    looker.goal.into_targets()
                },
                at: None,
                from: None,
            };
            return Ok((answer, taken));
        }
        let rest = rest_after(round.elapsed(), PACE);
        let left = search.wait.map(|wait| wait.saturating_sub(start.elapsed()));
        sleep(left.map_or(rest, |left| rest.min(left)));
    }
}

/// Looks again and again, at least `every` after the last time. `say` gets the first answer and each one that is different,
/// and gives whether anyone still listens. A look that fails is an answer too, since the next one can work.
pub fn watch(
    search: &Search,
    every: Duration,
    tools: &Tools,
    eyes: &mut impl Eyes,
    mut is_gone: impl FnMut() -> bool,
    mut say: impl FnMut(&Answer) -> bool,
) -> Result<()> {
    let mut looker = Looker::new(search, tools)?;
    let mut last: Option<Answer> = None;
    loop {
        let round = Instant::now();
        let answer = match looker.look(eyes) {
            Ok(()) => looker.answer(),
            Err(error) => Answer::error(error),
        };
        if !last.is_some_and(|last| last.says_the_same(&answer)) && !say(&answer) {
            return Ok(());
        }
        last = Some(answer);
        let mut left = rest_after(round.elapsed(), every);
        while !left.is_zero() {
            if is_gone() {
                return Ok(());
            }
            let part = left.min(LONGEST_REST);
            sleep(part);
            left -= part;
        }
    }
}

/// How one of the things to look for did.
#[derive(Serialize)]
struct Each {
    found: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    score: Option<f64>,
    /// The center, from the origin of the region.
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<(i32, i32)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}

/// A goal with its files loaded and its patterns checked.
enum Prepared {
    /// Each with its tolerance.
    Image(Vec<(Arc<Picture>, f64)>),
    /// None is any text.
    Text(Vec<Option<text::Pattern>>),
    /// Each with its tolerance.
    Pixel(Vec<([u8; 3], f64)>),
}

impl Prepared {
    fn new(goal: &Goal, tools: &Tools) -> Result<Self> {
        Ok(match goal {
            Goal::Image(images) => Self::Image(
                images
                    .iter()
                    .map(|wanted| Ok((tools.load(&wanted.file)?, wanted.tolerance)))
                    .collect::<Result<_>>()?,
            ),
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
            Goal::Pixel(colors) => Self::Pixel(
                colors
                    .iter()
                    .map(|color| (color.parts, color.tolerance))
                    .collect(),
            ),
        })
    }

    fn into_targets(self) -> Vec<Arc<Picture>> {
        match self {
            Self::Image(targets) => targets.into_iter().map(|(target, _)| target).collect(),
            Self::Text(_) | Self::Pixel(_) => Vec::new(),
        }
    }

    /// Everything in the same picture, from first to last. Also gives where it is in the picture. With `closest`, the answer
    /// says how all of them did, and has the closest one when none is found.
    fn search(
        &self,
        picture: &Picture,
        corner: (i32, i32),
        closest: bool,
        tools: &Tools,
        memory: &mut Memory,
    ) -> Result<(Answer, Option<Area>)> {
        match self {
            Self::Image(targets) => {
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
                best_of(targets, corner, closest, |(target, tolerance)| {
                    let limit = if closest { 100.0 } else { *tolerance };
                    let here = image::find(picture, target, limit)?;
                    let area = Area {
                        left: here.left,
                        top: here.top,
                        width: target.width(),
                        height: target.height(),
                    };
                    Some((area, here.score, here.score >= 100.0 - tolerance))
                })
            }
            Self::Pixel(colors) => best_of(colors, corner, closest, |(color, tolerance)| {
                let most = pixel::limit(*tolerance);
                let (left, top, difference) = match pixel::find(picture, *color, most) {
                    Some(found) => found,
                    None if closest => pixel::closest(picture, *color),
                    None => return None,
                };
                let area = Area {
                    left,
                    top,
                    width: 1,
                    height: 1,
                };
                Some((area, pixel::score(difference), difference <= most))
            }),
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
                let mut each = Vec::new();
                for (index, pattern) in patterns.iter().enumerate() {
                    let here = match pattern {
                        Some(pattern) => text::find(&lines, pattern)?,
                        None => text::all(&lines),
                    };
                    each.push(Each {
                        found: here.is_some(),
                        score: None,
                        at: here.as_ref().map(|here| center(here.area, corner)),
                        text: here.as_ref().map(|here| here.text.clone()),
                    });
                    if found.is_none() {
                        found = here.map(|here| (index, here));
                    }
                    if found.is_some() && !closest {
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
                let answer = answer.with("text", text::join(&lines));
                Ok((with_each(answer, &each, closest)?, area))
            }
        }
    }
}

/// The first that is found. Otherwise the closest, if `look` gives any: where it is, its score, and whether that is enough.
fn best_of<Wanted>(
    wanted: &[Wanted],
    corner: (i32, i32),
    closest: bool,
    look: impl Fn(&Wanted) -> Option<(Area, f64, bool)>,
) -> Result<(Answer, Option<Area>)> {
    let mut best: Option<(usize, Area, f64, bool)> = None;
    let mut each = Vec::new();
    for (index, one) in wanted.iter().enumerate() {
        let here = look(one);
        each.push(Each {
            found: here.is_some_and(|(_, _, is_found)| is_found),
            score: here.map(|(_, score, _)| rounded(score)),
            at: here.map(|(area, _, _)| center(area, corner)),
            text: None,
        });
        if let Some((area, score, is_found)) = here
            && best.is_none_or(|(_, _, highest, done)| !done && (is_found || score > highest))
        {
            best = Some((index, area, score, is_found));
        }
        if best.is_some_and(|(_, _, _, is_found)| is_found) && !closest {
            break;
        }
    }
    let Some((index, area, score, is_found)) = best else {
        return Ok((with_each(Answer::found(false), &each, closest)?, None));
    };
    let answer = with_place(Answer::found(is_found), area, corner)
        .with("score", format!("{:.1}", rounded(score)))
        .with("which", index);
    Ok((with_each(answer, &each, closest)?, Some(area)))
}

/// Down, so that it never looks closer than it is.
fn rounded(score: f64) -> f64 {
    (score * 10.0).floor() / 10.0
}

fn with_each(answer: Answer, each: &[Each], closest: bool) -> Result<Answer> {
    if !closest {
        return Ok(answer);
    }
    let each = serde_json::to_string(each).map_err(|error| error.to_string())?;
    Ok(answer.with("each", each))
}

fn center(area: Area, corner: (i32, i32)) -> (i32, i32) {
    (
        corner.0 + (area.left + area.width / 2) as i32,
        corner.1 + (area.top + area.height / 2) as i32,
    )
}

/// The center, and the size around it.
fn with_place(answer: Answer, area: Area, corner: (i32, i32)) -> Answer {
    let (x, y) = center(area, corner);
    answer
        .with("x", x)
        .with("y", y)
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
    fn look(&mut self) -> Result<View> {
        Ok(View {
            picture: self.0.clone(),
            corner: self.1,
            capture: None,
        })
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

/// Looks at the screens as they are now. `screens` gives all of them, each time again.
pub struct Live<'a, Screens> {
    pub screens: Screens,
    pub search: &'a Search,
    pub tools: &'a Tools,
}

impl<Screens: FnMut() -> Result<Arc<Vec<Screen>>>> Eyes for Live<'_, Screens> {
    fn look(&mut self) -> Result<View> {
        let screens = (self.screens)()?;
        let named = |name: &str| {
            screens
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
                    Origin::Window => until(FOCUS_TIME, || screen::active_window(&screens))?,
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
        let area = on_screens(&screens, &area)?;
        let start = Instant::now();
        let (picture, instead) = screen::capture_by(self.search.way, &screens, area)
            .inspect_err(|_| self.tools.forget_screens())?;
        let capture = Capture {
            way: self.search.way,
            took: start.elapsed(),
            instead,
        };
        Ok(View {
            picture: from_image(picture)?,
            corner: (area.left - origin.left, area.top - origin.top),
            capture: Some(capture),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command::{Command, parse};
    use std::sync::LazyLock;

    fn run(
        search: &Search,
        tools: &Tools,
        eyes: &mut impl Eyes,
        is_gone: impl FnMut() -> bool,
    ) -> Result<Answer> {
        super::run(search, tools, eyes, is_gone).map(|(answer, _)| answer)
    }

    /// For tests that read text, since a program can only load what that needs once.
    static TOOLS: LazyLock<Tools> = LazyLock::new(Tools::default);

    /// Shows pictures one after the other, and stays at the last.
    struct Film {
        pictures: Vec<Picture>,
        looks: usize,
    }

    impl Eyes for Film {
        fn look(&mut self) -> Result<View> {
            let picture = &self.pictures[self.looks.min(self.pictures.len() - 1)];
            self.looks += 1;
            Ok(View {
                picture: picture.clone(),
                corner: (100, -50),
                capture: None,
            })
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
        assert_eq!(rest_after(ms(1), PACE), ms(15));
        assert_eq!(rest_after(ms(10), PACE), ms(10));
        assert_eq!(rest_after(ms(80), PACE), ms(80));
        assert_eq!(rest_after(ms(900), PACE), ms(250));
        assert_eq!(rest_after(ms(5), ms(100)), ms(95));
        assert_eq!(rest_after(ms(80), ms(100)), ms(80));
    }

    #[test]
    fn a_slow_look_still_ends_on_time() {
        struct Slow(Film);
        impl Eyes for Slow {
            fn look(&mut self) -> Result<View> {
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
            let answer = run(&search, &TOOLS, &mut film(vec![game()]), || false).unwrap();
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
    fn says_how_each_one_does() {
        let each = |line: &str| {
            let answer = run(&search(line), &TOOLS, &mut film(vec![game()]), || false).unwrap();
            let text = answer.text();
            let each = text.lines().find_map(|line| line.strip_prefix("each="));
            let each: Vec<serde_json::Value> = serde_json::from_str(each.unwrap()).unwrap();
            (answer.code, each)
        };
        let (code, images) = each(
            "find-image --image FIXTURES/other.png --image FIXTURES/button.png --image FIXTURES/button.png --closest",
        );
        assert_eq!(code, 0);
        assert_eq!(images[0]["found"], false);
        assert!(images[0]["score"].as_f64().unwrap() < 90.0);
        assert_eq!(images[1]["score"], 100.0);
        assert_eq!(images[1]["at"], serde_json::json!([360, 60]));
        assert_eq!(images[2]["found"], true);

        let (code, texts) = each("read-text --text nothing --text HP --closest");
        assert_eq!((code, &texts[0]["found"]), (0, &false.into()));
        assert_eq!(texts[1]["text"], "HP");
    }

    #[test]
    fn finds_the_first_of_several_colors() {
        let tools = Tools::default();
        let mut pixels = vec![0; 40 * 20 * 4];
        pixels[(5 * 40 + 7) * 4..][..3].copy_from_slice(&[255, 136, 0]);
        let screen = Picture::new(40, 20, pixels).unwrap();
        let look = |line: &str| {
            run(
                &search(line),
                &tools,
                &mut film(vec![screen.clone()]),
                || false,
            )
            .unwrap()
        };
        let answer = look("find-pixel --color #ffffff --color #ff8800");
        assert_eq!(answer.code, 0);
        assert!(
            answer
                .text()
                .starts_with("found=1\nx=107\ny=-45\nwidth=1\nheight=1\nscore=100.0\nwhich=1\n"),
            "{}",
            answer.text()
        );
        assert_eq!(look("find-pixel --color #ffffff").code, 1);
        // All of it is this color, and the first one counts.
        let answer = look("find-pixel --color #000000 --color #ff8800");
        assert!(answer.text().contains("x=100\ny=-50\n"));
    }

    #[test]
    fn says_what_changes_while_it_watches() {
        let tools = Tools::default();
        let search = search("find-image --image FIXTURES/button.png --every 1");
        let mut screen = film(vec![plain(), plain(), game(), game(), plain()]);
        let mut codes = Vec::new();
        watch(
            &search,
            search.every.unwrap(),
            &tools,
            &mut screen,
            || false,
            |answer| {
                codes.push(answer.code);
                codes.len() < 3
            },
        )
        .unwrap();
        assert_eq!((codes, screen.looks), (vec![1, 0, 1], 5));
    }

    #[test]
    fn goes_on_watching_after_a_failed_look() {
        struct Blinking(usize);
        impl Eyes for Blinking {
            fn look(&mut self) -> Result<View> {
                self.0 += 1;
                if self.0 == 2 {
                    return Err("No window has the focus".to_string());
                }
                film(vec![game()]).look()
            }
        }
        let search = search("find-image --image FIXTURES/button.png --every 1");
        let mut codes = Vec::new();
        let mut eyes = Blinking(0);
        let say = |answer: &Answer| {
            codes.push(answer.code);
            codes.len() < 3
        };
        let every = Duration::from_millis(1);
        watch(&search, every, &Tools::default(), &mut eyes, || false, say).unwrap();
        assert_eq!(codes, [0, 2, 0]);

        let mut asked = 0;
        let gone = || {
            asked += 1;
            asked == 3
        };
        let mut screen = film(vec![plain()]);
        let listens = |_: &Answer| true;
        watch(
            &search,
            every,
            &Tools::default(),
            &mut screen,
            gone,
            listens,
        )
        .unwrap();
        assert_eq!(screen.looks, 3);
    }

    #[test]
    fn loads_a_picture_again_when_its_file_changes() {
        let tools = Tools::default();
        let file = std::env::temp_dir().join(format!("routd-load-{}.png", std::process::id()));
        let save = |size: u32| RgbaImage::new(size, 4).save(&file).unwrap();
        save(8);
        let first = tools.load(&file).unwrap();
        assert!(Arc::ptr_eq(&first, &tools.load(&file).unwrap()));
        save(300);
        assert_eq!(tools.load(&file).unwrap().width(), 300);
        std::fs::remove_file(&file).unwrap();
        assert!(tools.load(&file).is_err());
    }

    #[test]
    fn reads_text_and_finds_a_part_of_it() {
        let read =
            |line: &str| run(&search(line), &TOOLS, &mut film(vec![game()]), || false).unwrap();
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
        let answer = run(&search, &TOOLS, &mut file, || false).unwrap();
        assert!(
            answer.text().contains("text=HP 87/100\n"),
            "{}",
            answer.text()
        );
    }

    #[test]
    fn explains_what_is_wrong() {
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
                &TOOLS,
                &mut film(vec![small.clone()]),
                || false,
            );
            assert!(answer.unwrap_err().contains(error), "{line}");
        }
    }
}
