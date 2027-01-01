//! Pictures of the screen for the log: where a search looked, and where the mouse did something. Only in memory, and
//! only the latest. See docs/design/running.md, Logs.

use crate::command::Result;
use detect::{Area, Picture, image};
use image_codec::{ExtendedColorType, ImageEncoder, codecs::jpeg::JpegEncoder};
use screen::Rect;
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, VecDeque},
    hash::{DefaultHasher, Hash, Hasher},
    sync::{
        Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError,
        atomic::{AtomicU64, Ordering},
        mpsc::{Receiver, SyncSender, sync_channel},
    },
    thread,
    time::Duration,
};

/// For each space.
const MOST_BYTES: usize = 64 << 20;
/// Many can share one file, so their number has a limit too. As many as there are lines.
const MOST_PICTURES: usize = 50_000;
/// More would use too much memory while they wait, since these aren't compressed yet.
const MOST_WAITING: usize = 4;
const MOST_LOOKS: usize = 2;
/// For one that is still on its way.
const READY_TIME: Duration = Duration::from_secs(2);
const QUALITY: u8 = 88;
/// Around the mouse.
const AROUND: (i32, i32) = (480, 270);
/// Where the mouse comes from is on it too, unless the picture would be larger than this.
const LARGEST: (i32, i32) = (1280, 720);
const MARGIN: i32 = 60;

type Point = (i32, i32);

/// What is drawn on a picture, from its corner.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Marks {
    pub width: usize,
    pub height: usize,
    /// Left, top, width and height of what was found, or of what is closest to it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub found: Option<[usize; 4]>,
    /// How close it is, when it isn't close enough.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closest: Option<f64>,
    /// Which of several it is, counted from 0.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub which: Option<usize>,
    /// Where the mouse did something, and where it came from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<Point>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<Point>,
}

/// A picture that isn't compressed yet.
pub struct Taken {
    pub picture: Picture,
    /// What was found.
    pub area: Option<Area>,
    /// What to look for again, to say where the closest one is.
    pub targets: Vec<Arc<Picture>>,
    pub at: Option<Point>,
    pub from: Option<Point>,
}

/// On the desktop.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub at: Point,
    pub from: Option<Point>,
}

struct Job<Work> {
    space: String,
    number: u64,
    work: Work,
}

#[derive(Default)]
struct Shelf {
    /// From old to new.
    pictures: VecDeque<(u64, Marks, u64)>,
    /// By what is on them, with how many pictures use each. A screen that stays the same is only there once.
    files: HashMap<u64, (Arc<[u8]>, usize)>,
    bytes: usize,
    /// Still on their way.
    waiting: BTreeSet<u64>,
}

impl Shelf {
    fn add(&mut self, number: u64, marks: Marks, key: u64, file: Arc<[u8]>, most: usize) {
        let (_, uses) = self.files.entry(key).or_insert_with(|| {
            self.bytes += file.len();
            (file, 0)
        });
        *uses += 1;
        self.pictures.push_back((number, marks, key));
        while self.bytes > most || self.pictures.len() > MOST_PICTURES {
            let Some((_, _, key)) = self.pictures.pop_front() else {
                break;
            };
            if let Some((file, uses)) = self.files.get_mut(&key) {
                *uses -= 1;
                if *uses == 0 {
                    self.bytes -= file.len();
                    self.files.remove(&key);
                }
            }
        }
    }
}

#[derive(Default)]
struct Shelves {
    spaces: Mutex<BTreeMap<String, Shelf>>,
    changed: Condvar,
}

impl Shelves {
    fn lock(&self) -> MutexGuard<'_, BTreeMap<String, Shelf>> {
        self.spaces.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// It didn't work, or there are too many.
    fn give_up(&self, space: &str, number: u64) {
        if let Some(shelf) = self.lock().get_mut(space) {
            shelf.waiting.remove(&number);
        }
        self.changed.notify_all();
    }

    fn compress(&self, jobs: &Receiver<Job<Taken>>) {
        for Job {
            space,
            number,
            work,
        } in jobs
        {
            let marks = marks_of(&work);
            let key = key_of(&work.picture);
            let known = self
                .lock()
                .get(&space)
                .and_then(|shelf| shelf.files.get(&key))
                .map(|(file, _)| Arc::clone(file));
            let Some(file) = known.or_else(|| jpeg_of(&work.picture)) else {
                self.give_up(&space, number);
                continue;
            };
            // The log can have been cleared in the meantime.
            if let Some(shelf) = self.lock().get_mut(&space)
                && shelf.waiting.remove(&number)
            {
                shelf.add(number, marks, key, file, MOST_BYTES);
            }
            self.changed.notify_all();
        }
    }
}

fn marks_of(taken: &Taken) -> Marks {
    let Taken {
        picture,
        area,
        targets,
        at,
        from,
    } = taken;
    let mut marks = Marks {
        width: picture.width(),
        height: picture.height(),
        found: area.map(|area| [area.left, area.top, area.width, area.height]),
        at: *at,
        from: *from,
        ..Marks::default()
    };
    let closest = targets
        .iter()
        .enumerate()
        .filter_map(|(index, target)| Some((index, target, image::find(picture, target, 100.0)?)))
        // The first of those that are as close.
        .reduce(|a, b| if b.2.score > a.2.score { b } else { a });
    if let Some((index, target, best)) = closest {
        marks.which = (targets.len() > 1).then_some(index);
        marks.found = Some([best.left, best.top, target.width(), target.height()]);
        // Rounded down, like the score of an answer.
        marks.closest = Some((best.score * 10.0).floor() / 10.0);
    }
    marks
}

fn key_of(picture: &Picture) -> u64 {
    let mut hasher = DefaultHasher::new();
    (picture.width(), picture.height()).hash(&mut hasher);
    picture.pixels().hash(&mut hasher);
    hasher.finish()
}

fn jpeg_of(picture: &Picture) -> Option<Arc<[u8]>> {
    let colors: Vec<u8> = picture
        .pixels()
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|[red, green, blue, _]| [*red, *green, *blue])
        .collect();
    let mut file = Vec::new();
    JpegEncoder::new_with_quality(&mut file, QUALITY)
        .write_image(
            &colors,
            u32::try_from(picture.width()).ok()?,
            u32::try_from(picture.height()).ok()?,
            ExtendedColorType::Rgb8,
        )
        .ok()?;
    Some(file.into())
}

/// What to capture for a look. It can be partly outside of the screens.
fn area_of(Look { at, from }: Look) -> Rect {
    let (width, height) = AROUND;
    let around = Rect {
        left: at.0 - width / 2,
        top: at.1 - height / 2,
        right: at.0 + width / 2,
        bottom: at.1 + height / 2,
    };
    let Some(from) = from else { return around };
    let both = Rect {
        left: around.left.min(from.0 - MARGIN),
        top: around.top.min(from.1 - MARGIN),
        right: around.right.max(from.0 + MARGIN),
        bottom: around.bottom.max(from.1 + MARGIN),
    };
    if both.width() <= LARGEST.0 && both.height() <= LARGEST.1 {
        both
    } else {
        around
    }
}

/// Captures an area of the desktop, and says where the corner of the picture is.
type Camera = fn(Rect) -> Result<(Picture, Point)>;

pub struct Pictures {
    shelves: Arc<Shelves>,
    count: AtomicU64,
    camera: Camera,
    /// Threads that only start when there is something to do.
    compressing: OnceLock<SyncSender<Job<Taken>>>,
    looking: OnceLock<SyncSender<Job<Look>>>,
}

impl Default for Pictures {
    fn default() -> Self {
        Self::new(crate::search::capture)
    }
}

impl Pictures {
    fn new(camera: Camera) -> Self {
        Self {
            shelves: Arc::default(),
            count: AtomicU64::new(0),
            camera,
            compressing: OnceLock::new(),
            looking: OnceLock::new(),
        }
    }

    fn compressing(&self) -> &SyncSender<Job<Taken>> {
        self.compressing.get_or_init(|| {
            let (jobs, received) = sync_channel(MOST_WAITING);
            let shelves = Arc::clone(&self.shelves);
            thread::spawn(move || shelves.compress(&received));
            jobs
        })
    }

    fn looking(&self) -> &SyncSender<Job<Look>> {
        self.looking.get_or_init(|| {
            let (jobs, received) = sync_channel::<Job<Look>>(MOST_LOOKS);
            let (next, shelves) = (self.compressing().clone(), Arc::clone(&self.shelves));
            let camera = self.camera;
            thread::spawn(move || {
                for Job {
                    space,
                    number,
                    work,
                } in received
                {
                    let sent = camera(area_of(work)).is_ok_and(|(picture, corner)| {
                        let inside = |point: Point| (point.0 - corner.0, point.1 - corner.1);
                        let taken = Taken {
                            picture,
                            area: None,
                            targets: Vec::new(),
                            at: Some(inside(work.at)),
                            from: work.from.map(inside),
                        };
                        let job = Job {
                            space: space.clone(),
                            number,
                            work: taken,
                        };
                        next.try_send(job).is_ok()
                    });
                    if !sent {
                        shelves.give_up(&space, number);
                    }
                }
            });
            jobs
        })
    }

    /// Nobody waits for the picture, and there is none when too many come at once. Gives its number.
    fn add<Work>(&self, space: &str, work: Work, to: &SyncSender<Job<Work>>) -> Option<u64> {
        let number = self.count.fetch_add(1, Ordering::Relaxed) + 1;
        self.shelves
            .lock()
            .entry(space.to_string())
            .or_default()
            .waiting
            .insert(number);
        let job = Job {
            space: space.to_string(),
            number,
            work,
        };
        if to.try_send(job).is_ok() {
            return Some(number);
        }
        self.shelves.give_up(space, number);
        None
    }

    pub fn keep(&self, space: &str, taken: Taken) -> Option<u64> {
        self.add(space, taken, self.compressing())
    }

    pub fn look(&self, space: &str, look: Look) -> Option<u64> {
        self.add(space, look, self.looking())
    }

    /// A JPEG file. Nothing when it's gone, or when it didn't work.
    pub fn get(&self, space: &str, number: u64) -> Option<(Marks, Arc<[u8]>)> {
        let (spaces, _) = self
            .shelves
            .changed
            .wait_timeout_while(self.shelves.lock(), READY_TIME, |spaces| {
                spaces
                    .get(space)
                    .is_some_and(|shelf| shelf.waiting.contains(&number))
            })
            .unwrap_or_else(PoisonError::into_inner);
        let shelf = spaces.get(space)?;
        // They can be done in another order than they started.
        let (_, marks, key) = shelf
            .pictures
            .iter()
            .rev()
            .find(|(other, _, _)| *other == number)?;
        let (file, _) = shelf.files.get(key)?;
        Some((marks.clone(), Arc::clone(file)))
    }

    /// Every picture that is ready, from old to new: its number, its marks, and its file with a key. Some share one.
    pub fn all(&self, space: &str) -> Vec<(u64, Marks, u64, Arc<[u8]>)> {
        let spaces = self.shelves.lock();
        let Some(shelf) = spaces.get(space) else {
            return Vec::new();
        };
        shelf
            .pictures
            .iter()
            .filter_map(|(number, marks, key)| {
                let (file, _) = shelf.files.get(key)?;
                Some((*number, marks.clone(), *key, Arc::clone(file)))
            })
            .collect()
    }

    pub fn clear(&self, space: &str) {
        self.shelves.lock().remove(space);
        self.shelves.changed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plain(color: u8) -> Picture {
        Picture::new(64, 48, vec![color; 64 * 48 * 4]).unwrap()
    }

    fn taken(picture: Picture) -> Taken {
        Taken {
            picture,
            area: None,
            targets: Vec::new(),
            at: None,
            from: None,
        }
    }

    #[test]
    fn keeps_a_picture_with_its_marks() {
        let pictures = Pictures::default();
        let area = Area {
            left: 1,
            top: 2,
            width: 3,
            height: 4,
        };
        let found = Taken {
            area: Some(area),
            ..taken(plain(9))
        };
        let number = pictures.keep("a", found).unwrap();
        let (marks, file) = pictures.get("a", number).unwrap();
        assert_eq!((marks.width, marks.height), (64, 48));
        assert_eq!((marks.found, marks.closest), (Some([1, 2, 3, 4]), None));
        assert!(file.starts_with(&[0xFF, 0xD8, 0xFF]));
        assert_eq!(pictures.get("b", number), None);

        pictures.clear("a");
        assert_eq!(pictures.get("a", number), None);
    }

    #[test]
    fn says_where_the_closest_one_is() {
        let mut pixels = vec![0; 64 * 48 * 4];
        for y in 10..18 {
            for x in 20..28 {
                let at = (y * 64 + x) * 4;
                // A pattern, and a bit darker than what is looked for.
                pixels[at..at + 3].fill(if (x + y) % 2 == 0 { 200 } else { 40 });
            }
        }
        let target: Vec<u8> = (0..64)
            .flat_map(|at| [if (at / 8 + at % 8) % 2 == 0 { 240 } else { 40 }; 4])
            .collect();
        let missed = Taken {
            targets: vec![
                Arc::new(Picture::new(8, 8, vec![255; 256]).unwrap()),
                Arc::new(Picture::new(8, 8, target).unwrap()),
            ],
            ..taken(Picture::new(64, 48, pixels).unwrap())
        };
        let marks = marks_of(&missed);
        assert_eq!((marks.found, marks.which), (Some([20, 10, 8, 8]), Some(1)));
        assert!(
            marks
                .closest
                .is_some_and(|score| (70.0..100.0).contains(&score))
        );
    }

    #[test]
    fn a_screen_that_stays_the_same_is_only_there_once() {
        let mut shelf = Shelf::default();
        let file = |size: usize| -> Arc<[u8]> { vec![0; size].into() };
        shelf.add(1, Marks::default(), 7, file(40), 100);
        shelf.add(2, Marks::default(), 7, file(40), 100);
        assert_eq!((shelf.bytes, shelf.pictures.len()), (40, 2));
        shelf.add(3, Marks::default(), 8, file(50), 100);
        assert_eq!(shelf.bytes, 90);
        // Only goes when nothing uses it anymore.
        shelf.add(4, Marks::default(), 9, file(30), 100);
        let left: Vec<u64> = shelf
            .pictures
            .iter()
            .map(|(number, _, _)| *number)
            .collect();
        assert_eq!((shelf.bytes, left), (80, vec![3, 4]));
        assert!(!shelf.files.contains_key(&7));
    }

    #[test]
    fn leaves_some_out_when_there_are_too_many() {
        fn slow(_: Rect) -> Result<(Picture, Point)> {
            thread::sleep(Duration::from_millis(100));
            Ok((plain(1), (100, 50)))
        }
        let pictures = Pictures::new(slow);
        let look = Look {
            at: (110, 60),
            from: Some((90, 60)),
        };
        let numbers: Vec<_> = (0..20).map(|_| pictures.look("a", look)).collect();
        assert!(numbers[0].is_some());
        assert!(numbers.iter().flatten().count() <= MOST_LOOKS + 1);
        let (marks, _) = pictures.get("a", numbers[0].unwrap()).unwrap();
        assert_eq!((marks.at, marks.from), (Some((10, 10)), Some((-10, 10))));
    }

    #[test]
    fn a_failed_capture_has_no_picture() {
        let pictures = Pictures::new(|_| Err("No screen".to_string()));
        let look = Look {
            at: (0, 0),
            from: None,
        };
        let number = pictures.look("a", look).unwrap();
        assert_eq!(pictures.get("a", number), None);
    }

    #[test]
    fn looks_around_the_mouse() {
        let size = |from| {
            let area = area_of(Look {
                at: (1000, 500),
                from,
            });
            (area.left, area.top, area.width(), area.height())
        };
        assert_eq!(size(None), (760, 365, 480, 270));
        assert_eq!(size(Some((500, 450))), (440, 365, 800, 270));
        assert_eq!(size(Some((-2000, 450))), (760, 365, 480, 270));
    }
}
