//! Finding a pixel of some color.

use crate::Picture;

/// The most that two colors can differ: all of red, green and blue.
const MOST: u32 = 3 * 255;

/// From 0 (exact) to 100 (anything), as for images.
pub fn limit(tolerance: f64) -> u32 {
    (f64::from(MOST) * tolerance.clamp(0.0, 100.0) / 100.0) as u32
}

/// From 0 to 100, where 100 is the same color.
pub fn score(difference: u32) -> f64 {
    100.0 - f64::from(difference) * 100.0 / f64::from(MOST)
}

fn differences(picture: &Picture, color: [u8; 3]) -> impl Iterator<Item = u32> {
    picture
        .pixels()
        .as_chunks::<4>()
        .0
        .iter()
        .map(move |pixel| {
            pixel
                .iter()
                .zip(color)
                .map(|(a, b)| u32::from(a.abs_diff(b)))
                .sum()
        })
}

/// How far the first one from the top, then from the left, is from the corner. Only one that differs this much at most.
pub fn find(picture: &Picture, color: [u8; 3], most: u32) -> Option<(usize, usize, u32)> {
    differences(picture, color)
        .enumerate()
        .find(|(_, difference)| *difference <= most)
        .map(|(at, difference)| (at % picture.width(), at / picture.width(), difference))
}

/// The one that differs least, and the first of those that are as close.
pub fn closest(picture: &Picture, color: [u8; 3]) -> (usize, usize, u32) {
    let (at, difference) = differences(picture, color)
        .enumerate()
        .min_by_key(|(_, difference)| *difference)
        .unwrap_or((0, MOST));
    (at % picture.width(), at / picture.width(), difference)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Black, with some pixels of other colors.
    fn picture(pixels: &[(usize, usize, [u8; 3])]) -> Picture {
        let mut all = vec![0; 20 * 10 * 4];
        for (x, y, color) in pixels {
            all[(y * 20 + x) * 4..][..3].copy_from_slice(color);
        }
        Picture::new(20, 10, all).unwrap()
    }

    #[test]
    fn finds_the_topmost_then_the_leftmost() {
        let red = [255, 0, 0];
        let screen = picture(&[(3, 7, red), (15, 2, red), (9, 2, red), (1, 1, [250, 0, 0])]);
        assert_eq!(find(&screen, red, 0), Some((9, 2, 0)));
        assert_eq!(find(&screen, red, 5), Some((1, 1, 5)));
        assert_eq!(find(&screen, [0, 255, 0], 200), None);
    }

    #[test]
    fn says_what_is_closest() {
        let screen = picture(&[(3, 7, [200, 10, 0]), (4, 7, [250, 0, 0])]);
        let (x, y, difference) = closest(&screen, [255, 0, 0]);
        assert_eq!((x, y, difference), (4, 7, 5));
        assert!((99.3..99.4).contains(&score(difference)));
    }

    #[test]
    fn a_tolerance_counts_all_colors() {
        assert_eq!((limit(0.0), limit(10.0), limit(100.0)), (0, 76, 765));
        assert_eq!((score(0), score(765)), (100.0, 0.0));
    }
}
