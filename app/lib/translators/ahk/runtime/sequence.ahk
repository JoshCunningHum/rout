; Several keys in a row, such as `gd`. The first one is a hotkey, and this reads the others.
class RoutSequence {
  ; The longest pause between two keys, in ms.
  static gap := 1000
  static input := ""

  ; `options` has everything that starts with the key that was pressed. `rest` has the keys after it. Gives the
  ; first one that was pressed as a whole, and nothing if there is none. A short one waits for a longer one.
  static Read(options, key) {
    round := Rout.round
    pressed := RoutInput.PartsOf(key)
    place := 0
    whole := ""
    other := ""
    loop {
      longer := []
      isWhole := false
      for option in options {
        if option.rest.Length > place
          longer.Push(option)
        else if !isWhole
          whole := option, isWhole := true
      }
      if !longer.Length
        break
      pressed := RoutSequence.Next(pressed.vk)
      if !pressed
        break
      place += 1
      options := []
      for option in longer
        if RoutSequence.IsSame(option.rest[place], pressed)
          options.Push(option)
      if !options.Length {
        other := pressed
        break
      }
    }
    if round != Rout.round
      return ""
    ; A key that doesn't belong here can be the start of something else.
    if other
      SetTimer(() => RoutSequence.PressAgain(other), -10)
    return whole
  }

  ; Nothing when the time is up. No other program gets the key. Keys that a script sends don't count.
  static Next(last) {
    static modifiers := "{LCtrl}{RCtrl}{LAlt}{RAlt}{LShift}{RShift}{LWin}{RWin}"
    input := InputHook("L0 I1 T" RoutSequence.gap / 1000)
    input.KeyOpt("{All}", "ES")
    input.KeyOpt(modifiers, "-E -S")
    ; The last key repeats until it's let go of.
    code := Format("vk{:x}", last)
    name := "{" code "}"
    isHeld := GetKeyState(code, "P")
    if isHeld
      input.KeyOpt(name, "-E")
    RoutSequence.input := input
    input.Start()
    try {
      while input.InProgress {
        if isHeld && !GetKeyState(code, "P") {
          isHeld := false
          input.KeyOpt(name, "+E")
        }
        Sleep 1
      }
    } finally {
      input.Stop()
      RoutSequence.input := ""
    }
    if input.EndReason != "EndKey"
      return ""
    result := { vk: GetKeyVK(input.EndKey), modifiers: 0 }
    for symbol, number in RoutInput.modifiers
      if InStr(input.EndMods, symbol)
        result.modifiers += number
    return result
  }

  static IsSame(key, pressed) {
    parts := RoutInput.PartsOf(key)
    return parts.vk = pressed.vk && parts.modifiers = pressed.modifiers
  }

  static PressAgain(pressed) {
    for key in Rout.triggers {
      if RoutSequence.IsSame(key, pressed) && Rout.Wants(key)
        return Rout.Press(key)
    }
  }

  static Stop() {
    if RoutSequence.input
      RoutSequence.input.Stop()
  }
}
