; How a script that rout runs talks to routd: a line for each thing that happens. See docs/design/running.md.
; Without this, a script works on its own.
class RoutLive {
  static isOn := false
  static output := ""
  static panicKey := ""

  static Start(panicKey) {
    RoutLive.isOn := true
    RoutLive.panicKey := panicKey
    RoutLive.output := FileOpen("*", "w", "UTF-8-RAW")
    ; It has no window to show a mistake in, and nobody would close it.
    OnError((problem, *) => (RoutLive.Report("Script", problem), 1))
    ; routd is next to the AutoHotkey that runs this.
    SplitPath A_AhkPath, , &folder
    RoutTool.program := folder "\routd.exe"
  }

  static Say(line) {
    if !RoutLive.isOn
      return
    RoutLive.output.Write(line "`n")
    ; Writes it now.
    RoutLive.output.Read(0)
  }

  ; The panic key in Windows' own numbers, since routd listens for the second press.
  static Ready() {
    static numbers := Map("!", 1, "^", 2, "+", 4, "#", 8)
    key := RoutLive.panicKey
    modifiers := 0
    while StrLen(key) > 1 && numbers.Has(SubStr(key, 1, 1)) {
      modifiers += numbers[SubStr(key, 1, 1)]
      key := SubStr(key, 2)
    }
    RoutLive.Say("ready " modifiers " " GetKeyVK(key))
  }

  ; What is held down, so routd can let go of it when this script can't.
  static Held(names) {
    if !RoutLive.isOn
      return
    numbers := ""
    for name in names
      numbers .= (A_Index > 1 ? "," : "") GetKeyVK(name)
    RoutLive.Say("held " numbers)
  }

  static Report(what, problem) {
    text := what ": " (problem is Error ? problem.Message : "Something went wrong")
    RoutLive.Say("error " RegExReplace(text, "\s+", " "))
  }

  ; routd stops all the others, and starts everything again after the next press.
  static Panic() {
    RoutInput.ReleaseAll()
    RoutLive.Say("panic")
    ExitApp
  }
}
