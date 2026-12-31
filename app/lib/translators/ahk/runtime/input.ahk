; Keys and buttons that a script holds down, so nothing stays stuck when it stops.
class RoutInput {
  static held := Map()

  ; False when a script holds it already.
  static Down(name) {
    if RoutInput.held.Has(name)
      return false
    RoutInput.held[name] := true
    RoutLive.Held(RoutInput.held)
    SendEvent "{" name " down}"
    return true
  }

  static Up(name) {
    SendEvent "{" name " up}"
    if RoutInput.held.Has(name) {
      RoutInput.held.Delete(name)
      RoutLive.Held(RoutInput.held)
    }
  }

  static ReleaseAll() {
    names := []
    for name in RoutInput.held
      names.Push(name)
    for name in names
      RoutInput.Up(name)
  }

  ; By the user. `key` is written as for a hotkey, such as `^+e`.
  static IsHeld(key) {
    static modifiers := Map("^", ["Ctrl"], "!", ["Alt"], "+", ["Shift"], "#", ["LWin", "RWin"])
    while StrLen(key) > 1 && modifiers.Has(SubStr(key, 1, 1)) {
      isHeld := false
      for name in modifiers[SubStr(key, 1, 1)]
        isHeld := isHeld || GetKeyState(name, "P")
      if !isHeld
        return false
      key := SubStr(key, 2)
    }
    return GetKeyState(key, "P") = 1
  }

  ; For `key_down()` with a text that isn't known before: `<C-s>` as `^s`.
  static KeyOf(text) {
    static modifiers := Map("C", "^", "A", "!", "S", "+", "D", "#")
    static names := Map("cr", "Enter", "esc", "Escape", "bs", "Backspace", "del", "Delete", "pageup", "PgUp", "pagedown", "PgDn", "lt", "<")
    if StrLen(text) < 3 || SubStr(text, 1, 1) != "<" || SubStr(text, -1) != ">"
      return text ~= "^[A-Z]$" ? "+" StrLower(text) : text
    text := SubStr(text, 2, StrLen(text) - 2)
    result := ""
    while StrLen(text) > 2 && SubStr(text, 2, 1) = "-" && modifiers.Has(StrUpper(SubStr(text, 1, 1))) {
      result .= modifiers[StrUpper(SubStr(text, 1, 1))]
      text := SubStr(text, 3)
    }
    return result names.Get(StrLower(text), text)
  }
}
