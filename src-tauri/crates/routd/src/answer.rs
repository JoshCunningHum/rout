use serde::{Deserialize, Serialize};

/// What a command prints, one `name=value` per line. AHK has no JSON reader, and this needs none.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Answer {
    /// 0 is found or done, 1 is not found, and 2 means that something went wrong.
    pub code: u8,
    values: Vec<(String, String)>,
}

impl Answer {
    pub fn done() -> Self {
        Self::default()
    }

    pub fn found(is_found: bool) -> Self {
        Self {
            code: (!is_found).into(),
            ..Self::default()
        }
        .with("found", u8::from(is_found))
    }

    pub fn error(error: impl ToString) -> Self {
        Self {
            code: 2,
            ..Self::default()
        }
        .with("error", error.to_string())
    }

    pub fn with(mut self, name: &str, value: impl ToString) -> Self {
        self.values.push((name.to_string(), value.to_string()));
        self
    }

    /// What only says how a look went, which is different each time.
    const ABOUT_THE_LOOK: [&str; 6] = ["ms", "score", "capture", "capturems", "instead", "each"];

    /// Whether it says the same about the screen.
    pub fn says_the_same(&self, other: &Self) -> bool {
        let said = |answer: &Self| {
            let values = answer.values.iter();
            values
                .filter(|(name, _)| !Self::ABOUT_THE_LOOK.contains(&name.as_str()))
                .cloned()
                .collect::<Vec<_>>()
        };
        self.code == other.code && said(self) == said(other)
    }

    /// For a script that asks through the pipe. The empty line is the end, since none of the others can be empty.
    pub fn plain(&self) -> String {
        format!("code={}\n{}\n", self.code, self.text())
    }

    pub fn text(&self) -> String {
        self.values
            .iter()
            .map(|(name, value)| {
                let value = value
                    .replace('\\', "\\\\")
                    .replace('\r', "")
                    .replace('\n', "\\n");
                format!("{name}={value}\n")
            })
            .collect()
    }
}
