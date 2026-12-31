//! Finding a picture inside another one, at the same size.
//!
//! The search is exact: it gives the same answer as comparing every pixel at every position. It's fast
//! because a position is left as soon as it can't be good enough anymore.
//!
//! The target is covered with small tiles, and the tile that differs most decides. With an average over the
//! whole target, one changed digit would hardly count, and a mostly plain target would match any plain area.

use crate::Picture;
use std::{
    cmp::Reverse,
    sync::atomic::{AtomicU64, AtomicUsize, Ordering},
    thread,
};

/// The longest side of a tile. Smaller targets are a single tile in that direction.
const TILE: usize = 8;
/// A tile is left after this many rows if it already differs too much.
const ROWS: usize = 2;
/// Fewer positions than this aren't worth starting threads for.
const SMALL_SEARCH: usize = 30_000;
/// How many rows a thread takes at a time.
const BATCH: usize = 8;
/// Enough for the positions in any picture that fits in memory, next to a difference of 16 bits.
const POSITION_BITS: u32 = 48;
const POSITION_MASK: u64 = (1 << POSITION_BITS) - 1;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Match {
    pub left: usize,
    pub top: usize,
    /// From 0 to 100, where 100 is the same picture.
    pub score: f64,
}

/// The best match that is within the tolerance, which goes from 0 (exact) to 100 (anything). Of equally good
/// ones, the first from the top, then from the left.
///
/// A tolerance of 100 gives the closest there is, which takes longer.
pub fn find(picture: &Picture, target: &Picture, tolerance: f64) -> Option<Match> {
    let columns = (picture.width() + 1).checked_sub(target.width())?;
    let rows = (picture.height() + 1).checked_sub(target.height())?;
    if columns == 0 || rows == 0 {
        return None;
    }
    let tiles = Tiles::new(picture, target);
    // The best so far, as one number: how much it differs, then its position. The lowest wins, so of equally
    // good ones it's the first. It starts at the tolerance, after the last position.
    let start = (u64::from(tiles.limit(tolerance)) << POSITION_BITS) | (columns * rows) as u64;
    let best = AtomicU64::new(start);
    let next = AtomicUsize::new(0);
    let search = || {
        loop {
            let first = next.fetch_add(BATCH, Ordering::Relaxed);
            if first >= rows {
                return;
            }
            for position in first * columns..rows.min(first + BATCH) * columns {
                let least = best.load(Ordering::Relaxed);
                let is_later = position as u64 > least & POSITION_MASK;
                // A later one has to be better, not just as good. Nothing is better than the same picture,
                // and all that follows in this thread is later too.
                let Some(most) = ((least >> POSITION_BITS) as u32).checked_sub(is_later.into())
                else {
                    return;
                };
                let (left, top) = (position % columns, position / columns);
                if let Some(difference) = tiles.compare(picture, left, top, most) {
                    let found = (u64::from(difference) << POSITION_BITS) | position as u64;
                    best.fetch_min(found, Ordering::Relaxed);
                }
            }
        }
    };

    let threads = if columns * rows < SMALL_SEARCH {
        1
    } else {
        thread::available_parallelism()
            .map_or(1, |count| count.get())
            .min(rows.div_ceil(BATCH))
    };
    thread::scope(|scope| {
        for _ in 1..threads {
            scope.spawn(search);
        }
        search();
    });

    let best = best.into_inner();
    if best == start {
        return None;
    }
    let (difference, position) = (best >> POSITION_BITS, (best & POSITION_MASK) as usize);
    Some(Match {
        left: position % columns,
        top: position / columns,
        score: 100.0 - difference as f64 / f64::from(tiles.most) * 100.0,
    })
}

struct Tile {
    /// Where its first byte is in the picture, from the position that is compared.
    offset: usize,
    /// Its rows, one after the other.
    pixels: Vec<u8>,
}

struct Tiles {
    tiles: Vec<Tile>,
    /// Bytes in a row of a tile, and of the picture.
    row: usize,
    stride: usize,
    /// How much a tile differs at most: black against white.
    most: u32,
}

impl Tiles {
    fn new(picture: &Picture, target: &Picture) -> Self {
        let (width, height) = (target.width().min(TILE), target.height().min(TILE));
        let (row, stride) = (width * 4, picture.width() * 4);
        let mut tiles = Vec::new();
        for top in starts(target.height(), height) {
            for left in starts(target.width(), width) {
                let pixels: Vec<u8> = (top..top + height)
                    .flat_map(|y| {
                        let start = (y * target.width() + left) * 4;
                        &target.pixels()[start..start + row]
                    })
                    .copied()
                    .collect();
                tiles.push(Tile {
                    offset: top * stride + left * 4,
                    pixels,
                });
            }
        }
        // The ones that stand out most rule out a wrong position the soonest.
        tiles.sort_by_cached_key(|tile| Reverse(contrast(&tile.pixels)));
        Self {
            tiles,
            row,
            stride,
            most: (width * height * 3 * 255) as u32,
        }
    }

    fn limit(&self, tolerance: f64) -> u32 {
        (f64::from(self.most) * tolerance.clamp(0.0, 100.0) / 100.0).floor() as u32
    }

    /// How much the worst tile differs, or None if that is more than `most`.
    #[inline]
    fn compare(&self, picture: &Picture, left: usize, top: usize, most: u32) -> Option<u32> {
        let position = top * self.stride + left * 4;
        let mut worst = 0;
        for tile in &self.tiles {
            let place = &picture.pixels()[position + tile.offset..];
            worst = worst.max(if self.row == TILE * 4 {
                difference::<{ TILE * 4 }>(&tile.pixels, place, self.stride, most)?
            } else {
                difference_of_any(&tile.pixels, place, self.row, self.stride, most)?
            });
        }
        Some(worst)
    }
}

/// Where tiles start so that they cover the whole length. The last one overlaps the one before it when they
/// don't fit exactly.
fn starts(length: usize, tile: usize) -> impl Iterator<Item = usize> {
    (0..length.div_ceil(tile)).map(move |index| (index * tile).min(length - tile))
}

/// How far the pixels are from their average color.
fn contrast(pixels: &[u8]) -> u64 {
    let count = (pixels.len() / 4) as u64;
    (0..3)
        .map(|channel| {
            let values = || {
                pixels
                    .iter()
                    .skip(channel)
                    .step_by(4)
                    .map(|&value| u64::from(value))
            };
            let average = values().sum::<u64>() / count;
            values().map(|value| value.abs_diff(average)).sum::<u64>()
        })
        .sum()
}

/// With a row length that is known beforehand, which the compiler turns into much faster code.
#[inline(always)]
fn difference<const ROW: usize>(
    tile: &[u8],
    place: &[u8],
    stride: usize,
    most: u32,
) -> Option<u32> {
    let mut sum = 0;
    for (index, rows) in tile.chunks(ROW * ROWS).enumerate() {
        for (row, pixels) in rows.as_chunks::<ROW>().0.iter().enumerate() {
            let start = (index * ROWS + row) * stride;
            let other: &[u8; ROW] = place[start..start + ROW].try_into().ok()?;
            sum += pixels
                .iter()
                .zip(other)
                .map(|(a, b)| u32::from(a.abs_diff(*b)))
                .sum::<u32>();
        }
        if sum > most {
            return None;
        }
    }
    Some(sum)
}

fn difference_of_any(
    tile: &[u8],
    place: &[u8],
    row: usize,
    stride: usize,
    most: u32,
) -> Option<u32> {
    let mut sum = 0;
    for (index, pixels) in tile.chunks(row).enumerate() {
        let start = index * stride;
        sum += pixels
            .iter()
            .zip(&place[start..start + row])
            .map(|(a, b)| u32::from(a.abs_diff(*b)))
            .sum::<u32>();
        if sum > most {
            return None;
        }
    }
    Some(sum)
}
