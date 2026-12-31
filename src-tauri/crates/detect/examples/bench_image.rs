//! How long finding an image takes. Run with `cargo run --release -p detect --example bench_image`.

use detect::{Area, Picture, image::find};
use std::{hint::black_box, time::Instant};

fn main() {
    println!(
        "{:<12} {:<10} {:<9} {:>10} {:>10} {:>10}",
        "screen", "picture", "target", "found", "not there", "closest"
    );
    for (name, width, height) in [("800x600", 800, 600), ("4K", 3840, 2160)] {
        for (kind, picture) in [
            ("interface", interface(width, height)),
            ("game", game(width, height)),
            ("plain", interface_of(width, height, 0)),
        ] {
            for (target_width, target_height) in [(24, 24), (90, 60), (300, 200)] {
                let area = Area {
                    left: width * 3 / 4 - target_width / 2,
                    top: height * 3 / 4 - target_height / 2,
                    width: target_width,
                    height: target_height,
                };
                let target = picture.cut(area).unwrap();
                let missing = changed(&target);
                println!(
                    "{name:<12} {kind:<10} {:<9} {:>7.2} ms {:>7.2} ms {:>7.2} ms",
                    format!("{target_width}x{target_height}"),
                    time(&picture, &target, 10.0),
                    time(&picture, &missing, 10.0),
                    time(&picture, &missing, 100.0),
                );
            }
        }
    }
}

/// The middle one of several runs.
fn time(picture: &Picture, target: &Picture, tolerance: f64) -> f64 {
    let mut times: Vec<f64> = (0..15)
        .map(|_| {
            let start = Instant::now();
            black_box(find(black_box(picture), black_box(target), tolerance));
            start.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    times.sort_by(f64::total_cmp);
    times[times.len() / 2]
}

/// With a mark in the middle that is nowhere on the screen.
fn changed(target: &Picture) -> Picture {
    let mut pixels = target.pixels().to_vec();
    let (left, top) = (target.width() / 2 - 6, target.height() / 2 - 6);
    for y in 0..12 {
        for x in 0..12 {
            let color = if (x / 3 + y / 3) % 2 == 0 {
                [255, 0, 255]
            } else {
                [0, 255, 0]
            };
            pixels[((top + y) * target.width() + left + x) * 4..][..3].copy_from_slice(&color);
        }
    }
    Picture::new(target.width(), target.height(), pixels).unwrap()
}

fn hash(x: usize, y: usize) -> usize {
    let mixed =
        (x.wrapping_mul(374_761_393) ^ y.wrapping_mul(668_265_263)).wrapping_mul(1_274_126_177);
    mixed ^ (mixed >> 16)
}

fn draw(width: usize, height: usize, color: impl Fn(usize, usize) -> [u8; 3]) -> Picture {
    let pixels = (0..height)
        .flat_map(|y| (0..width).map(move |x| (x, y)))
        .flat_map(|(x, y)| {
            let [red, green, blue] = color(x, y);
            [red, green, blue, 255]
        })
        .collect();
    Picture::new(width, height, pixels).unwrap()
}

/// Plain panels with rows of something like text.
fn interface(width: usize, height: usize) -> Picture {
    interface_of(width, height, 3)
}

fn interface_of(width: usize, height: usize, lines: usize) -> Picture {
    draw(width, height, |x, y| {
        let panel = 30 + (hash(x / 160, y / 90) % 4 * 6) as u8;
        let is_text = y / 18 % 5 < lines && y % 18 > 5 && hash(x / 2, y / 2).is_multiple_of(3);
        if is_text {
            [210, 210, 215]
        } else {
            [panel, panel, panel + 4]
        }
    })
}

/// Soft shapes with noise on top.
fn game(width: usize, height: usize) -> Picture {
    draw(width, height, |x, y| {
        let wave = |scale: f64, shift: f64| {
            ((x as f64 / scale + shift).sin() + (y as f64 / (scale * 0.7) - shift).cos()) * 50.0
        };
        let noise = (hash(x, y) % 24) as f64;
        [(37.0, 0.0), (61.0, 1.3), (23.0, 2.1)]
            .map(|(scale, shift)| (110.0 + wave(scale, shift) + noise) as u8)
    })
}
