//! How well and how fast text is read.
//!
//! `cargo run --release -p detect --example bench_text <pictures> <finding model> <reading model> [-v]`
//! The folder has a `list.tsv` with a file, its group, width, height and text per line, and the pictures as raw
//! RGBA pixels.

use detect::{
    Picture,
    text::{Reader, join},
};
use std::{collections::BTreeMap, env, error::Error, fs, path::Path, time::Instant};

#[derive(Default)]
struct Total {
    pictures: usize,
    exact: usize,
    letters: usize,
    mistakes: usize,
    times: Vec<f64>,
}

fn main() -> Result<(), Box<dyn Error>> {
    let arguments: Vec<String> = env::args().skip(1).collect();
    let [folder, finder, reader, options @ ..] = arguments.as_slice() else {
        return Err("Give a folder and two models".into());
    };
    let start = Instant::now();
    let mut engine = Reader::new(&fs::read(finder)?, &fs::read(reader)?)?;
    println!("loaded in {:.0} ms", start.elapsed().as_secs_f64() * 1000.0);

    let mut totals: BTreeMap<String, Total> = BTreeMap::new();
    for entry in fs::read_to_string(Path::new(folder).join("list.tsv"))?.lines() {
        let [file, group, width, height, expected] = entry.split('\t').collect::<Vec<_>>()[..]
        else {
            continue;
        };
        let expected = expected.replace("\\n", "\n");
        let pixels = fs::read(Path::new(folder).join(file))?;
        let picture = Picture::new(width.parse()?, height.parse()?, pixels).ok_or("Wrong size")?;
        let mut times = Vec::new();
        let mut read = String::new();
        for _ in 0..3 {
            let start = Instant::now();
            read = join(&engine.read(&picture)?);
            times.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        times.sort_by(f64::total_cmp);
        let mistakes = distance(&expected, &read);
        if mistakes > 0 && options.iter().any(|option| option == "-v") {
            println!("{file} [{group}] {expected:?} -> {read:?}");
        }
        let total = totals.entry(group.to_string()).or_default();
        total.pictures += 1;
        total.exact += usize::from(mistakes == 0);
        total.letters += expected.chars().count();
        total.mistakes += mistakes;
        total.times.push(times[1]);
    }
    println!(
        "{:<14} {:>8} {:>9} {:>9} {:>9}",
        "group", "exact", "mistakes", "middle", "slowest"
    );
    for (group, mut total) in totals {
        total.times.sort_by(f64::total_cmp);
        println!(
            "{group:<14} {:>3}/{:<4} {:>8.2}% {:>6.1} ms {:>6.1} ms",
            total.exact,
            total.pictures,
            total.mistakes as f64 / total.letters as f64 * 100.0,
            total.times[total.times.len() / 2],
            total.times[total.times.len() - 1],
        );
    }
    Ok(())
}

/// How many letters have to be added, removed or changed.
fn distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, a) in a.chars().enumerate() {
        let mut corner = row[0];
        row[0] = i + 1;
        for (j, &b) in b.iter().enumerate() {
            let next = (corner + usize::from(a != b))
                .min(row[j] + 1)
                .min(row[j + 1] + 1);
            corner = std::mem::replace(&mut row[j + 1], next);
        }
    }
    row[b.len()]
}
