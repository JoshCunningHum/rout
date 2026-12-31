//! Reading text with the PP-OCR models: one finds where text is, the other reads it line by line.

use crate::{Area, Picture};
pub use fancy_regex::Regex as Pattern;
use fancy_regex::RegexBuilder;
use ort::{
    session::{Session, builder::GraphOptimizationLevel},
    value::TensorRef,
};
use std::{fmt::Display, ops::Range, thread};

/// The height the reading model was made for.
const LINE_HEIGHT: usize = 48;
/// The finding model needs sizes that are a multiple of this.
const STEP: usize = 32;
/// Space around the picture, since text that touches the edge is easily missed.
const MARGIN: usize = 16;
/// How sure the finding model has to be that a pixel is text, and on average for the whole box.
const TEXT_PIXEL: f32 = 0.3;
const TEXT_BOX: f32 = 0.5;
/// The model marks only the core of a line. This is how much is added around it.
const GROW: f32 = 1.6;
/// Lines read with less confidence than this are left out.
const CONFIDENCE: f32 = 0.5;

/// What can be read besides ASCII.
const EXTRA: &str = "°×€£¥";

pub type Result<T> = std::result::Result<T, String>;

fn text(error: impl Display) -> String {
    error.to_string()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Letter {
    pub letter: char,
    /// The columns of the picture it is in.
    pub columns: Range<usize>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub area: Area,
    pub letters: Vec<Letter>,
    /// From 0 to 1.
    pub confidence: f32,
}

impl Line {
    pub fn text(&self) -> String {
        self.letters.iter().map(|letter| letter.letter).collect()
    }
}

pub struct Reader {
    finder: Session,
    reader: Session,
    /// What each output of the reading model stands for. The first one is a gap between letters, and the ones
    /// that rout doesn't read are None.
    letters: Vec<Option<char>>,
}

impl Reader {
    /// Takes the two models. Loading them takes a while, so keep the reader.
    pub fn new(finder: &[u8], reader: &[u8]) -> Result<Self> {
        let environment = ort::init()
            .with_name("rout")
            .with_telemetry(false)
            .build()
            .map_err(text)?;
        let load = |model: &[u8]| -> Result<Session> {
            Session::builder(&environment)
                .map_err(text)?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(text)?
                .with_intra_threads(threads())
                .map_err(text)?
                // Otherwise its threads keep the processor busy between searches.
                .with_intra_op_spinning(false)
                .map_err(text)?
                .commit_from_memory(model)
                .map_err(text)
        };
        let (finder, reader) = (load(finder)?, load(reader)?);
        let names = reader
            .metadata()
            .map_err(text)?
            .custom("character")
            .ok_or("The reading model doesn't say which letters it knows")?;
        let letters = std::iter::once(None)
            .chain(names.lines().map(known_letter))
            .chain([Some(' ')])
            .collect();
        Ok(Self {
            finder,
            reader,
            letters,
        })
    }

    /// All text in the picture, from top to bottom and from left to right.
    pub fn read(&mut self, picture: &Picture) -> Result<Vec<Line>> {
        let mut lines = Vec::new();
        for area in self.find_lines(picture)? {
            if let Some(line) = self.read_line(picture, area)? {
                lines.push(line);
            }
        }
        Ok(lines)
    }

    /// Where there is text.
    pub fn find_lines(&mut self, picture: &Picture) -> Result<Vec<Area>> {
        let (width, height) = (picture.width(), picture.height());
        let scale = finding_scale(width, height);
        let scaled = |length: usize| {
            ((length + 2 * MARGIN) as f32 * scale / STEP as f32).ceil() as usize * STEP
        };
        let (across, down) = (scaled(width), scaled(height));
        let input = resize(
            picture,
            across,
            down,
            |x, y| (x / scale - MARGIN as f32, y / scale - MARGIN as f32),
            1.0 / scale,
        );
        let shape = [1usize, 3, down, across];
        let outputs = self
            .finder
            .run(ort::inputs![
                TensorRef::from_array_view((shape, input.as_slice())).map_err(text)?
            ])
            .map_err(text)?;
        let (_, map) = outputs[0].try_extract_tensor::<f32>().map_err(text)?;
        if map.len() != across * down {
            return Err("The finding model gave an unexpected answer".to_string());
        }

        let mut areas: Vec<Area> = blobs(map, across, down)
            .into_iter()
            .filter_map(|blob| {
                let to_picture = |at: f32, end: usize| {
                    (at / scale - MARGIN as f32).round().clamp(0.0, end as f32) as usize
                };
                let (left, right) = (to_picture(blob.left, width), to_picture(blob.right, width));
                let (top, bottom) = (
                    to_picture(blob.top, height),
                    to_picture(blob.bottom, height),
                );
                (right > left + 2 && bottom > top + 3).then(|| Area {
                    left,
                    top,
                    width: right - left,
                    height: bottom - top,
                })
            })
            .collect();
        in_reading_order(&mut areas);
        Ok(areas)
    }

    /// Reads one line, or None when it isn't sure enough.
    pub fn read_line(&mut self, picture: &Picture, area: Area) -> Result<Option<Line>> {
        let scale = LINE_HEIGHT as f32 / area.height as f32;
        let used = (area.width as f32 * scale).ceil().max(1.0) as usize;
        // Some empty space at the end, up to a multiple of what the model looks at as one step.
        let across = (used + 8).next_multiple_of(16).max(64);
        let (left, top) = (area.left as f32, area.top as f32);
        let mut input = resize(
            picture,
            across,
            LINE_HEIGHT,
            |x, y| (left + x / scale, top + y / scale),
            1.0 / scale,
        );
        for row in input.chunks_exact_mut(across) {
            row[used.min(across)..].fill(0.0);
        }
        let shape = [1usize, 3, LINE_HEIGHT, across];
        let outputs = self
            .reader
            .run(ort::inputs![
                TensorRef::from_array_view((shape, input.as_slice())).map_err(text)?
            ])
            .map_err(text)?;
        let (_, chances) = outputs[0].try_extract_tensor::<f32>().map_err(text)?;
        let kinds = self.letters.len();
        if chances.is_empty() || !chances.len().is_multiple_of(kinds) {
            return Err("The reading model gave an unexpected answer".to_string());
        }

        let steps = chances.len() / kinds;
        let step = across as f32 / steps as f32 / scale;
        let mut letters: Vec<Letter> = Vec::new();
        let (mut sum, mut previous) = (0.0, 0);
        for (index, chances) in chances.chunks_exact(kinds).enumerate() {
            let (best, chance) = self
                .letters
                .iter()
                .zip(chances)
                .enumerate()
                .filter(|(kind, (letter, _))| *kind == 0 || letter.is_some())
                .fold((0, f32::MIN), |best, (kind, (_, &chance))| {
                    if chance > best.1 {
                        (kind, chance)
                    } else {
                        best
                    }
                });
            let column = |at: f32| {
                ((left + at * step).round() as usize).clamp(area.left, area.left + area.width)
            };
            // The same letter in steps next to each other is one letter.
            if best == previous && best != 0 {
                if let Some(last) = letters.last_mut() {
                    last.columns.end = column(index as f32 + 1.0);
                }
            } else if let Some(letter) = self.letters[best] {
                letters.push(Letter {
                    letter,
                    columns: column(index as f32)..column(index as f32 + 1.0),
                });
                sum += chance;
            }
            previous = best;
        }
        let confidence = sum / letters.len().max(1) as f32;
        while letters.last().is_some_and(|last| last.letter == ' ') {
            letters.pop();
        }
        let spaces = letters
            .iter()
            .take_while(|first| first.letter == ' ')
            .count();
        letters.drain(..spaces);
        Ok(
            (!letters.is_empty() && confidence >= CONFIDENCE).then_some(Line {
                area,
                letters,
                confidence,
            }),
        )
    }
}

/// More threads than this hardly make it faster, and would take them from a game.
fn threads() -> usize {
    thread::available_parallelism().map_or(1, |count| count.get().div_ceil(2).min(4))
}

fn known_letter(name: &str) -> Option<char> {
    let mut letters = name.chars();
    let letter = letters.next()?;
    let is_known = letter.is_ascii_graphic() || EXTRA.contains(letter);
    (letters.next().is_none() && is_known).then_some(letter)
}

/// Small text is found better when it's enlarged, which is cheap for a small region.
fn finding_scale(width: usize, height: usize) -> f32 {
    if width * height <= 400 * 300 {
        2.0
    } else {
        1.0
    }
}

/// Makes the input for a model: from -1 to 1, all of blue, then green, then red. `place` says where a pixel is
/// in the picture, and `size` how much of the picture it covers. Outside, the nearest pixel is repeated.
fn resize(
    picture: &Picture,
    across: usize,
    down: usize,
    place: impl Fn(f32, f32) -> (f32, f32),
    size: f32,
) -> Vec<f32> {
    // Each pixel is mixed from the ones near it. When it gets smaller that's more than two, or thin strokes
    // would fall between them.
    let reach = size.max(1.0);
    let weights = |center: f32, end: usize| -> Vec<(usize, f32)> {
        let first = (center - reach).floor() as i64;
        let last = (center + reach).ceil() as i64;
        let mut weights: Vec<_> = (first..=last)
            .filter_map(|index| {
                let weight = 1.0 - (index as f32 + 0.5 - center).abs() / reach;
                (weight > 0.0).then(|| (index.clamp(0, end as i64 - 1) as usize, weight))
            })
            .collect();
        let sum: f32 = weights.iter().map(|(_, weight)| weight).sum();
        weights.iter_mut().for_each(|(_, weight)| *weight /= sum);
        weights
    };
    let columns: Vec<_> = (0..across)
        .map(|x| weights(place(x as f32 + 0.5, 0.0).0, picture.width()))
        .collect();
    let rows: Vec<_> = (0..down)
        .map(|y| weights(place(0.0, y as f32 + 0.5).1, picture.height()))
        .collect();

    // First across, only for the rows that are needed, then down.
    let first = rows.iter().flatten().map(|(y, _)| *y).min().unwrap_or(0);
    let last = rows.iter().flatten().map(|(y, _)| *y).max().unwrap_or(0);
    let narrow: Vec<[f32; 3]> = (first..=last)
        .flat_map(|y| {
            let row = &picture.pixels()[y * picture.width() * 4..][..picture.width() * 4];
            columns.iter().map(move |weights| {
                weights.iter().fold([0.0; 3], |mut sum, &(x, weight)| {
                    for (channel, sum) in sum.iter_mut().enumerate() {
                        *sum += f32::from(row[x * 4 + channel]) * weight;
                    }
                    sum
                })
            })
        })
        .collect();
    let mut input = vec![0.0; 3 * across * down];
    let (blue, rest) = input.split_at_mut(across * down);
    let (green, red) = rest.split_at_mut(across * down);
    for (y, weights) in rows.iter().enumerate() {
        for x in 0..across {
            let mut sum = [0.0; 3];
            for &(row, weight) in weights {
                let pixel = narrow[(row - first) * across + x];
                for channel in 0..3 {
                    sum[channel] += pixel[channel] * weight;
                }
            }
            let index = y * across + x;
            red[index] = sum[0] / 127.5 - 1.0;
            green[index] = sum[1] / 127.5 - 1.0;
            blue[index] = sum[2] / 127.5 - 1.0;
        }
    }
    input
}

struct Blob {
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
}

/// The boxes around connected pixels that are likely text, grown to the full size of the line.
fn blobs(map: &[f32], width: usize, height: usize) -> Vec<Blob> {
    let mut seen = vec![false; map.len()];
    let mut blobs = Vec::new();
    let mut open = Vec::new();
    for start in 0..map.len() {
        if seen[start] || map[start] <= TEXT_PIXEL {
            continue;
        }
        seen[start] = true;
        open.push(start);
        let (mut left, mut top, mut right, mut bottom) = (width, height, 0, 0);
        let (mut sum, mut count) = (0.0, 0);
        while let Some(index) = open.pop() {
            let (x, y) = (index % width, index / width);
            (left, right) = (left.min(x), right.max(x));
            (top, bottom) = (top.min(y), bottom.max(y));
            sum += map[index];
            count += 1;
            for near_y in y.saturating_sub(1)..=(y + 1).min(height - 1) {
                for near_x in x.saturating_sub(1)..=(x + 1).min(width - 1) {
                    let near = near_y * width + near_x;
                    if !seen[near] && map[near] > TEXT_PIXEL {
                        seen[near] = true;
                        open.push(near);
                    }
                }
            }
        }
        let (across, down) = ((right - left + 1) as f32, (bottom - top + 1) as f32);
        if sum / (count as f32) < TEXT_BOX || across < 3.0 || down < 3.0 {
            continue;
        }
        let grow = across * down * GROW / (2.0 * (across + down));
        blobs.push(Blob {
            left: left as f32 - grow,
            top: top as f32 - grow,
            right: (right + 1) as f32 + grow,
            bottom: (bottom + 1) as f32 + grow,
        });
    }
    blobs
}

/// Whether two areas are next to each other, on the same line.
fn same_row(a: &Area, b: &Area) -> bool {
    let overlap = (a.top + a.height).min(b.top + b.height) as i64 - a.top.max(b.top) as i64;
    overlap * 2 > a.height.min(b.height) as i64
}

fn in_reading_order(areas: &mut Vec<Area>) {
    areas.sort_by_key(|area| (area.top * 2 + area.height, area.left));
    let mut rows: Vec<Vec<Area>> = Vec::new();
    for area in areas.drain(..) {
        match rows.last_mut() {
            Some(row) if row.iter().any(|other| same_row(other, &area)) => row.push(area),
            _ => rows.push(vec![area]),
        }
    }
    for mut row in rows {
        row.sort_by_key(|area| area.left);
        areas.append(&mut row);
    }
}

/// The lines as one text: pieces next to each other with a space, the others on a line of their own.
pub fn join(lines: &[Line]) -> String {
    let mut joined = String::new();
    for (index, line) in lines.iter().enumerate() {
        if index > 0 {
            let is_next_to = same_row(&lines[index - 1].area, &line.area);
            joined.push(if is_next_to { ' ' } else { '\n' });
        }
        joined.extend(line.letters.iter().map(|letter| letter.letter));
    }
    joined
}

#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub area: Area,
    pub text: String,
}

/// The syntax is close to JavaScript's, which the editor checks, but not the same everywhere.
pub fn pattern(pattern: &str, match_case: bool) -> Result<Pattern> {
    RegexBuilder::new(pattern)
        .case_insensitive(!match_case)
        .build()
        .map_err(|error| format!("This pattern can't be used: {error}"))
}

/// The first place in the text that fits the pattern. The area is only of the part that fits.
pub fn find(lines: &[Line], pattern: &Pattern) -> Result<Option<Found>> {
    let joined = join(lines);
    for found in pattern.find_iter(&joined) {
        let found = found.map_err(text)?;
        // A pattern like `a*` also fits nothing at all between letters.
        if found.as_str().is_empty() {
            continue;
        }
        let mut areas = Vec::new();
        // Between two lines there is always one character.
        let mut start = 0;
        for line in lines {
            for letter in &line.letters {
                let end = start + letter.letter.len_utf8();
                if start < found.end() && end > found.start() {
                    areas.push(Area {
                        left: letter.columns.start,
                        width: letter.columns.len().max(1),
                        ..line.area
                    });
                }
                start = end;
            }
            start += 1;
        }
        return Ok(around(&areas).map(|area| Found {
            area,
            text: found.as_str().to_string(),
        }));
    }
    Ok(None)
}

/// Everything that was read, if anything.
pub fn all(lines: &[Line]) -> Option<Found> {
    let areas: Vec<_> = lines.iter().map(|line| line.area).collect();
    Some(Found {
        area: around(&areas)?,
        text: join(lines),
    })
}

/// The smallest area with all of them inside.
fn around(areas: &[Area]) -> Option<Area> {
    let left = areas.iter().map(|area| area.left).min()?;
    let top = areas.iter().map(|area| area.top).min()?;
    let right = areas.iter().map(|area| area.left + area.width).max()?;
    let bottom = areas.iter().map(|area| area.top + area.height).max()?;
    Some(Area {
        left,
        top,
        width: right - left,
        height: bottom - top,
    })
}

/// What was read before, to only read lines again when their pixels changed.
#[derive(Default)]
pub struct Memory(Vec<(Area, Picture, Option<Line>)>);

impl Reader {
    /// Like `read`, for a picture that is mostly the same as the last one with this memory.
    pub fn read_again(&mut self, picture: &Picture, memory: &mut Memory) -> Result<Vec<Line>> {
        let mut read = Vec::new();
        for area in self.find_lines(picture)? {
            let Some(cut) = picture.cut(area) else {
                continue;
            };
            let known = memory
                .0
                .iter()
                .find(|(other, pixels, _)| *other == area && *pixels == cut);
            let line = match known {
                Some((.., line)) => line.clone(),
                None => self.read_line(picture, area)?,
            };
            read.push((area, cut, line));
        }
        memory.0 = read;
        Ok(memory
            .0
            .iter()
            .filter_map(|(.., line)| line.clone())
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each letter is 10 pixels wide.
    fn line(left: usize, top: usize, text: &str) -> Line {
        let letters: Vec<_> = text
            .chars()
            .enumerate()
            .map(|(index, letter)| Letter {
                letter,
                columns: left + index * 10..left + index * 10 + 10,
            })
            .collect();
        let area = Area {
            left,
            top,
            width: letters.len() * 10,
            height: 20,
        };
        Line {
            area,
            letters,
            confidence: 1.0,
        }
    }

    fn found(lines: &[Line], wanted: &str, match_case: bool) -> Option<(String, Area)> {
        find(lines, &pattern(wanted, match_case).unwrap())
            .unwrap()
            .map(|found| (found.text, found.area))
    }

    #[test]
    fn joins_pieces_and_lines() {
        let lines = [line(0, 0, "HP"), line(100, 3, "87"), line(0, 40, "Gold")];
        assert_eq!(join(&lines), "HP 87\nGold");
    }

    #[test]
    fn finds_only_the_part_that_fits() {
        let lines = [line(0, 0, "20° out"), line(50, 40, "Gold: 1,250")];
        assert_eq!(
            found(&lines, r"[\d,]+$", false),
            Some((
                "1,250".to_string(),
                Area {
                    left: 110,
                    top: 40,
                    width: 50,
                    height: 20
                }
            ))
        );
        assert_eq!(found(&lines, "gold", false).unwrap().0, "Gold");
        assert_eq!(found(&lines, "gold", true), None);
        assert_eq!(found(&lines, "x*", false), None);
        // Over two lines, and with something that has to follow.
        assert_eq!(
            found(&lines, r"out\sGold(?=:)", false).unwrap().1,
            Area {
                left: 40,
                top: 0,
                width: 50,
                height: 60
            }
        );
    }

    #[test]
    fn explains_a_wrong_pattern() {
        assert!(
            pattern("(", false)
                .unwrap_err()
                .starts_with("This pattern can't be used")
        );
    }

    #[test]
    fn puts_areas_in_reading_order() {
        let area = |left, top| Area {
            left,
            top,
            width: 50,
            height: 20,
        };
        let mut areas = vec![area(0, 60), area(200, 0), area(10, 4), area(100, 62)];
        in_reading_order(&mut areas);
        assert_eq!(
            areas,
            [area(10, 4), area(200, 0), area(0, 60), area(100, 62)]
        );
    }
}
