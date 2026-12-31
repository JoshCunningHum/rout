//! rout's background program. See docs/design/running.md and docs/design/tools.md.
//!
//! `routd serve` keeps running and does the work. The other commands send it a request, print the answer and
//! exit with a code that says how it went.

mod answer;
mod command;
mod pipe;
mod search;
mod serve;

use answer::Answer;
use std::process::ExitCode;

const HELP: &str = "\
routd serve        Run in the background
routd quit         Stop it
routd find-image   Find a picture on the screen
  --image FILE       What to find
  --tolerance N      How different it may be, from 0 (exact) to 100. 10 when missing
  --closest          Also say where the closest one is when it isn't found
routd read-text    Read text on the screen
  --text PATTERN     What to find, as a regular expression. Any text when missing
  --match-case       Uppercase and lowercase are different

Both take:
  --region PLACE:LEFT,TOP,RIGHT,BOTTOM
                     Where to look. PLACE is window (the active one), desktop, or screen:NAME.
                     The main screen when missing
  --wait MS          How long to keep looking. -1 is forever, and 0 when missing looks once
  --in FILE          Look in this picture instead of on the screen, with PLACE picture
";

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let answer = match arguments.first().map(String::as_str) {
        Some("serve") => serve::run(),
        None | Some("help" | "--help" | "-h") => {
            print!("{HELP}");
            return ExitCode::SUCCESS;
        }
        Some(_) => pipe::ask(arguments),
    }
    .unwrap_or_else(Answer::error);
    print!("{}", answer.text());
    ExitCode::from(answer.code)
}
