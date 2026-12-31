use detect::{
    Area, Picture,
    image::{Match, find},
};

/// Always the same numbers, so a failure can be repeated.
struct Random(u64);

impl Random {
    fn below(&mut self, end: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % end as u64) as usize
    }

    /// With few different colors, many places look alike.
    fn picture(&mut self, width: usize, height: usize, colors: usize) -> Picture {
        let step = 255 / (colors - 1);
        let pixels = (0..width * height * 4)
            .map(|_| (self.below(colors) * step) as u8)
            .collect();
        Picture::new(width, height, pixels).unwrap()
    }
}

fn plain(width: usize, height: usize, value: u8) -> Picture {
    Picture::new(width, height, vec![value; width * height * 4]).unwrap()
}

fn starts(length: usize) -> Vec<usize> {
    let tile = length.min(8);
    let mut starts: Vec<_> = (0..=length - tile).step_by(tile).collect();
    if !(length - tile).is_multiple_of(tile) {
        starts.push(length - tile);
    }
    starts
}

/// The obvious way: every pixel at every position.
fn slowly(picture: &Picture, target: &Picture, tolerance: f64) -> Option<Match> {
    let color = |of: &Picture, x: usize, y: usize, channel: usize| {
        i64::from(of.pixels()[(y * of.width() + x) * 4 + channel])
    };
    let (width, height) = (target.width().min(8), target.height().min(8));
    let most = (width * height * 3 * 255) as f64;
    let mut best: Option<(i64, usize, usize)> = None;
    for top in 0..=picture.height() - target.height() {
        for left in 0..=picture.width() - target.width() {
            let mut worst = 0;
            for tile_top in starts(target.height()) {
                for tile_left in starts(target.width()) {
                    let mut sum = 0;
                    for y in tile_top..tile_top + height {
                        for x in tile_left..tile_left + width {
                            for channel in 0..3 {
                                sum += (color(target, x, y, channel)
                                    - color(picture, left + x, top + y, channel))
                                .abs();
                            }
                        }
                    }
                    worst = worst.max(sum);
                }
            }
            if worst as f64 <= (most * tolerance / 100.0).floor()
                && best.is_none_or(|(least, ..)| worst < least)
            {
                best = Some((worst, top, left));
            }
        }
    }
    best.map(|(worst, top, left)| Match {
        left,
        top,
        score: 100.0 - worst as f64 / most * 100.0,
    })
}

#[test]
fn gives_the_same_answer_as_comparing_everything() {
    let mut random = Random(0x9E37_79B9_7F4A_7C15);
    let mut found = 0;
    for round in 0..400 {
        let (width, height) = (1 + random.below(60), 1 + random.below(40));
        let colors = 2 + random.below(5);
        let picture = random.picture(width, height, colors);
        let (target_width, target_height) = (1 + random.below(width), 1 + random.below(height));
        // Half of them are cut out and changed a little, the others are most likely not there.
        let target = if round % 2 == 0 {
            let cut = picture
                .cut(Area {
                    left: random.below(width - target_width + 1),
                    top: random.below(height - target_height + 1),
                    width: target_width,
                    height: target_height,
                })
                .unwrap();
            let noise = 1 + random.below(60);
            let pixels = cut
                .pixels()
                .iter()
                .map(|value| value.saturating_add(random.below(noise) as u8))
                .collect();
            Picture::new(target_width, target_height, pixels).unwrap()
        } else {
            random.picture(target_width, target_height, colors)
        };
        for tolerance in [0.0, 10.0, 35.0, 100.0] {
            let expected = slowly(&picture, &target, tolerance);
            assert_eq!(
                find(&picture, &target, tolerance),
                expected,
                "round {round}, tolerance {tolerance}"
            );
            found += usize::from(expected.is_some());
        }
    }
    assert!(found > 400, "only {found} were there to find");
}

#[test]
fn gives_the_same_answer_with_several_threads() {
    let mut random = Random(42);
    let picture = random.picture(400, 300, 2);
    // It's in many places, so the threads find it at about the same time.
    let target = picture
        .cut(Area {
            left: 211,
            top: 250,
            width: 3,
            height: 2,
        })
        .unwrap();
    let expected = slowly(&picture, &target, 20.0);
    for _ in 0..50 {
        assert_eq!(find(&picture, &target, 20.0), expected);
    }
}

#[test]
fn finds_it_in_every_corner() {
    let picture = Random(7).picture(320, 200, 6);
    let (width, height) = (21, 13);
    for (left, top) in [(0, 0), (299, 0), (0, 187), (299, 187)] {
        let target = picture
            .cut(Area {
                left,
                top,
                width,
                height,
            })
            .unwrap();
        assert_eq!(
            find(&picture, &target, 0.0),
            Some(Match {
                left,
                top,
                score: 100.0
            })
        );
    }
}

#[test]
fn needs_room_for_the_target() {
    let picture = plain(20, 20, 0);
    assert!(find(&picture, &plain(20, 20, 0), 0.0).is_some());
    assert_eq!(find(&picture, &plain(21, 5, 0), 100.0), None);
    assert_eq!(find(&picture, &plain(5, 21, 0), 100.0), None);
    assert_eq!(find(&picture, &plain(50, 50, 0), 100.0), None);
}

#[test]
fn a_plain_target_only_matches_its_color() {
    let picture = plain(50, 50, 100);
    assert_eq!(find(&picture, &plain(10, 10, 130), 10.0), None);
    let close = find(&picture, &plain(10, 10, 110), 10.0).unwrap();
    assert_eq!((close.left, close.top), (0, 0));
    assert!((close.score - 96.08).abs() < 0.01, "{}", close.score);
}

#[test]
fn a_small_difference_in_a_large_target_counts() {
    // A plain button with a small mark, which is missing on the screen.
    let screen = plain(200, 100, 200);
    let mut pixels = plain(120, 40, 200).pixels().to_vec();
    for y in 16..24 {
        for x in 56..64 {
            pixels[(y * 120 + x) * 4..][..3].fill(20);
        }
    }
    let button = Picture::new(120, 40, pixels).unwrap();
    assert_eq!(find(&screen, &button, 10.0), None);
}

#[test]
fn refuses_pictures_that_make_no_sense() {
    assert!(Picture::new(0, 5, vec![]).is_none());
    assert!(Picture::new(2, 2, vec![0; 15]).is_none());
    assert!(Picture::new(usize::MAX, 2, vec![0; 16]).is_none());
    let picture = plain(10, 10, 0);
    assert!(
        picture
            .cut(Area {
                left: 5,
                top: 5,
                width: 6,
                height: 1
            })
            .is_none()
    );
    assert!(
        picture
            .cut(Area {
                left: usize::MAX,
                top: 0,
                width: 2,
                height: 1
            })
            .is_none()
    );
}
