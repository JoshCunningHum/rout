//! rout's background program. See docs/design/running.md and docs/design/tools.md.
//!
//! `routd serve` keeps running and does the work. The other commands send it a request, print the answer and
//! exit with a code that says how it went.

mod answer;
mod command;
mod log;
mod pictures;
mod pipe;
mod process;
mod search;
mod serve;
mod spaces;
#[cfg(windows)]
mod tray;

use answer::Answer;
use std::process::ExitCode;

const HELP: &str = "\
routd serve        Run in the background
routd quit         Stop every space, then this
routd run SPACE VERSION
                   Start a space with the script that rout wrote for it, or replace the one that is running
routd stop SPACE   Stop a space
routd panic        Stop everything, like the panic key
routd resume       Start again what that stopped
routd status       Say how every space is doing, as JSON
routd watch        The same again after each change
routd log SPACE    What a space did, as JSON, and then what it does
routd more SPACE LINE
                   Everything about one line of that, with its picture
routd dump SPACE   The whole log with everything about each line, as one line of JSON
routd clear SPACE  Forget what a space did
routd values SPACE Say what the variables of a running space have, as JSON
routd find-image   Find a picture on the screen
  --image FILE       What to find
  --tolerance N      How different it may be, from 0 (exact) to 100. 10 when missing
                     Both can be there again, for other pictures to look for at the same time
routd read-text    Read text on the screen
  --text PATTERN     What to find, as a regular expression. Any text when missing or empty
                     Can be there again, for other texts to look for at the same time
  --match-case       Uppercase and lowercase are different
routd find-pixel   Find a color on the screen
  --color COLOR      What to find, like #ff8800
  --tolerance N      As for a picture. Both can be there again

find-image, read-text and find-pixel also take:
  --region PLACE:LEFT,TOP,RIGHT,BOTTOM
                     Where to look. PLACE is window (the active one), desktop, or screen:NAME.
                     The main screen when missing
  --wait MS          How long to keep looking. -1 is forever, and 0 when missing looks once
  --every MS         Keep looking instead, this long from one look to the next, and say each time
                     when something changed
  --closest          Also say how each of them does, and where the closest one is when none is found
  --capture WAY      How to take a picture of the screen: standard, or duplication for Desktop Duplication
                     on Windows
  --keep SPACE:FLOW  Keep the picture for the log of a space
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
        Some("status" | "watch" | "log" | "dump") => pipe::print(arguments),
        Some(_) if arguments.iter().any(|argument| argument == "--every") => pipe::print(arguments),
        Some(_) => pipe::ask(arguments),
    }
    .unwrap_or_else(Answer::error);
    print!("{}", answer.text());
    ExitCode::from(answer.code)
}
