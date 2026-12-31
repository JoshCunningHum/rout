//! What a browser calls a key. See app/lib/keys.ts, which reads these names.

/// The code of a letter or digit, and the plain character of a US keyboard. The latter counts while Ctrl,
/// Alt or Win is held, when the system gives something else.
pub fn code_of(us: Option<char>) -> String {
    match us {
        Some(letter) if letter.is_ascii_lowercase() => {
            format!("Key{}", letter.to_ascii_uppercase())
        }
        Some(digit) if digit.is_ascii_digit() => format!("Digit{digit}"),
        _ => String::new(),
    }
}

/// `typed` is what the key writes on the keyboard's own layout.
pub fn key_of(
    name: Option<&str>,
    us: Option<char>,
    typed: Option<char>,
    is_shortcut: bool,
) -> String {
    if let Some(name) = name {
        return name.to_string();
    }
    let typed = typed.filter(|character| !character.is_control());
    let character = if is_shortcut {
        us.or(typed)
    } else {
        typed.or(us)
    };
    character.map_or("Unidentified".to_string(), String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_keys_like_a_browser() {
        assert_eq!(code_of(Some('t')), "KeyT");
        assert_eq!(code_of(Some('1')), "Digit1");
        assert_eq!(code_of(Some(',')), "");
        assert_eq!(key_of(Some("Enter"), None, Some('\r'), false), "Enter");
        assert_eq!(key_of(None, Some('1'), Some('!'), false), "!");
        // Alt+t is † on a Mac, and Ctrl+[ is Esc.
        assert_eq!(key_of(None, Some('t'), Some('†'), true), "t");
        assert_eq!(key_of(None, Some('['), Some('\u{1b}'), true), "[");
        // On a layout where this key is another letter.
        assert_eq!(key_of(None, Some(';'), Some('ö'), false), "ö");
        assert_eq!(key_of(None, None, None, false), "Unidentified");
    }
}
