; Checks on Windows what the tests on a Mac can't. Built by scripts/build-selftest.ts, which adds the runtime
; and the cases. It only types and clicks in its own window, and writes one report to the temporary folder.
class SelfTest {
  static lines := []
  static failed := 0
  static passed := 0
  static problems := []
  static clicks := 0
  static isFinished := false

  static Say(line) => SelfTest.lines.Push(line)

  static Expect(name, found, expected) {
    if RoutValue.TypeOf(found) = RoutValue.TypeOf(expected) && RoutValue.Equal(found, expected, true) {
      SelfTest.passed += 1
      return
    }
    SelfTest.failed += 1
    SelfTest.Say("FAILED  " name "`n        found    " RoutValue.Text(found) "`n        expected " RoutValue.Text(expected))
  }

  ; One part that breaks doesn't keep the others from running.
  static Attempt(name, action) {
    try {
      action()
    } catch Any as problem {
      SelfTest.failed += 1
      SelfTest.Say("BROKE   " name "`n        " (problem is Error ? problem.Message " (line " problem.Line ")" : "?"))
    }
  }

  static Formula(name, work, expected) => SelfTest.Attempt(name, () => SelfTest.Expect(name, work(), expected))

  static Fails(name, work) {
    try {
      result := work()
    } catch Any {
      SelfTest.passed += 1
      return
    }
    SelfTest.failed += 1
    SelfTest.Say("FAILED  " name " should be a mistake, but gives " RoutValue.Text(result))
  }

  static Run() {
    ; Errors go to the report instead of a notification.
    Rout.DefineProp("Report", { Call: (self, what, problem) => SelfTest.problems.Push(what ": " (problem is Error ? problem.Message : "?")) })
    SetTimer () => SelfTest.Finish("It took too long and was stopped"), -90000
    SelfTest.Say("AutoHotkey " A_AhkVersion ", " (A_PtrSize * 8) " bit, Windows " A_OSVersion ", " MonitorGetCount() " screens")
    Rout.Start([TriggerSpace], "^!F11")
    SelfTest.Attempt("Formulas", SelfTestFormulas)
    SelfTest.Attempt("Keys", () => SelfTest.Keys())
    SelfTest.Attempt("Flows", () => SelfTest.Flows())
    SelfTest.Attempt("Waits", () => SelfTest.Waits())
    SelfTest.Attempt("Triggers", () => SelfTest.Triggers())
    SelfTest.Attempt("Screens", () => SelfTest.Screens())
    SelfTest.Attempt("Window", () => SelfTest.Window())
    SelfTest.Attempt("Options", () => SelfTest.Options())
    SelfTest.Attempt("routd", () => SelfTest.Routd())
    SelfTest.Finish()
  }

  static NewFlow() => RoutFlow({ space: TriggerSpace, trigger: { first: "" }, isRunning: false })

  static Keys() {
    for name in SELF_TEST_KEYS
      SelfTest.Attempt("The key " name, Hotkey.Bind("$" name, (*) => 0, "Off"))
  }

  static Flows() {
    for one in SELF_TEST_FLOWS {
      SelfTest.problems := []
      start := { space: one.space, trigger: one.space.triggers[1], isRunning: false }
      SelfTest.Attempt(one.name, ObjBindMethod(RoutFlow(start), "Run"))
      SelfTest.Expect(one.name, Trim(one.space.v_trace), one.logs)
      SelfTest.Expect(one.name ": has ended", start.isRunning, false)
      SelfTest.Expect(one.name ": mistakes", SelfTest.problems.Length, one.mistakes)
    }
    SelfTest.problems := []
  }

  static Waits() {
    for ms in [1, 5, 40, 250] {
      from := Rout.Ticks()
      SelfTest.NewFlow().Wait(ms)
      took := Rout.Ticks() - from
      SelfTest.Expect("Wait " ms " ms, took " Round(took, 2), took >= ms && took < ms + 5, true)
    }
  }

  static Send(keys) {
    ; Level 1 counts as pressed by the user.
    SendLevel 1
    SendEvent keys
    SendLevel 0
  }

  ; A flow pauses whatever started it, also this test. Only a timer gets in between.
  static Later(ms, action) => SetTimer(action, -ms)

  static Trace(name, expected) {
    SelfTest.Expect(name, Trim(TriggerSpace.v_trace), expected)
    TriggerSpace.v_trace := ""
  }

  static Triggers() {
    SelfTest.Later(150, () => SelfTest.Send("{F24}"))
    SelfTest.Send("{F24}")
    Sleep 800
    SelfTest.Trace("A flow waits for the key that started it, and ends when the next one doesn't come", "a b")

    SelfTest.Send("{F22}")
    Sleep 100
    SelfTest.Trace("The first trigger whose guard holds runs", "second")
    TriggerSpace.v_n := 1
    SelfTest.Send("{F22}")
    Sleep 100
    SelfTest.Trace("The guard is checked for each press", "first")
    TriggerSpace.v_n := 0

    SendEvent "{F22}"
    Sleep 100
    SelfTest.Trace("Keys sent by a script start nothing", "")

    SelfTest.Later(100, () => SelfTest.Send("{F21}"))
    SelfTest.Later(200, () => SelfTest.Expect("A running flow holds its key", RoutInput.held.Has("F20"), 1))
    SelfTest.Later(300, () => SelfTest.Send("^!{F11}"))
    SelfTest.Send("{F21}")
    Sleep 600
    SelfTest.Expect("The panic key turns triggers off", Rout.isOn, false)
    SelfTest.Expect("The panic key lets go of keys", RoutInput.held.Count, 0)
    SelfTest.Trace("A second press of a running trigger is ignored", "loop")
    SelfTest.Send("{F22}")
    Sleep 100
    SelfTest.Trace("Nothing starts after the panic key", "")
    SelfTest.Send("^!{F11}")
    Sleep 100
    SelfTest.Send("{F22}")
    Sleep 100
    SelfTest.Trace("The panic key turns triggers on again", "second")
    SelfTest.Expect("Mistakes in triggers", SelfTest.problems.Length, 0)
    for problem in SelfTest.problems
      SelfTest.Say("Note    " problem)
  }

  static Screens() {
    before := RoutScreen.Mouse()
    for index, screen in RoutScreen.All(true) {
      MonitorGet index, &left, &top, &right, &bottom
      SelfTest.Say("Note    Screen " index " is " screen.name ", " (right - left) "x" (bottom - top) " at " left ", " top)
      spot := RoutPosition((right - left) // 2, (bottom - top) // 2, screen.name)
      SelfTest.NewFlow().MoveTo(spot)
      SelfTest.Expect("The mouse is at the middle of screen " index, RoutValue.Text(RoutScreen.Mouse()), RoutValue.Text(RoutScreen.OnDesktop(spot)))
    }
    SelfTest.NewFlow().MoveTo(before)
  }

  static Window() {
    box := Gui("+AlwaysOnTop -DPIScale", "rout self-test")
    edit := box.AddEdit("w600 h200 Multi WantTab")
    button := box.AddButton("w200 h60", "Click")
    button.OnEvent("Click", (*) => SelfTest.clicks += 1)
    box.Show()
    WinActivate box.Hwnd
    if !WinWaitActive(box.Hwnd, , 3)
      throw Error("The window of the self-test didn't get the focus, so nothing was typed")

    flow := SelfTest.NewFlow()
    ; Never types into something else.
    Check := (name, action, expected) => SelfTest.Attempt(name, () => SelfTest.Typed(box, edit, name, action, expected))
    Check("Type", () => flow.Type(SELF_TEST_TEXT, 0), SELF_TEST_TEXT)
    Check("Press every character", () => flow.Press(SELF_TEST_PRESSES, 5, 5), SELF_TEST_CHARACTERS)
    Check("Hold a key for others", Holds, "ABc")
    A_Clipboard := "before"
    Check("Paste", () => flow.Paste("pasted é"), "pasted é")
    SelfTest.Expect("The clipboard is put back", A_Clipboard, "before")

    WinGetPos &x, &y, &width, &height, button.Hwnd
    corner := RoutScreen.WindowCorner()
    center := RoutPosition(x + width // 2 - corner[1], y + height // 2 - corner[2])
    if WinActive(box.Hwnd) {
      flow.Click("LButton", 2, center, [], 10, 700)
      Sleep 200
      SelfTest.Expect("Two clicks, measured from the window", SelfTest.clicks, 2)
      SelfTest.Expect("The color under the mouse", RoutScreen.PixelColor(center) ~= "^#[\da-f]{6}$", 1)
      SelfTest.Expect("The active window by its title", RoutScreen.IsActive([{ title: ["startsWith", "ROUT self", false] }]), true)
      SelfTest.Expect("Another title", RoutScreen.IsActive([{ title: ["equals", "rout", false] }]), false)
    }
    box.Destroy()
    SelfTest.Attempt("Mouse", () => SelfTest.Mouse())

    Holds() {
      flow.KeysDown([["Shift"]])
      flow.Press([["a"], ["b"]], 5, 5)
      flow.KeysUp([["Shift"]])
      flow.Press([["c"]], 5, 5)
    }
  }

  ; In an empty window, which writes down what it gets.
  static Mouse() {
    box := Gui("+AlwaysOnTop -DPIScale", "rout self-test")
    box.Show("w700 h400")
    WinActivate box.Hwnd
    if !WinWaitActive(box.Hwnd, , 3)
      throw Error("The window of the self-test didn't get the focus, so the mouse wasn't used")
    log := [], moves := 0, wheel := ""
    ; Otherwise a press is missed when it comes right after a move.
    Thread "Interrupt", 0
    handlers := Map(0x200, Moved, 0x201, Pressed, 0x202, Released, 0x20A, Turned, 0x20E, Turned)
    for message, handler in handlers
      OnMessage(message, handler)
    flow := SelfTest.NewFlow()
    client := Buffer(8, 0)
    DllCall("ClientToScreen", "Ptr", box.Hwnd, "Ptr", client)
    corner := RoutScreen.WindowCorner()
    left := NumGet(client, 0, "Int") - corner[1], top := NumGet(client, 4, "Int") - corner[2]
    At := (x, y) => RoutPosition(left + x, top + y)

    ; Windows adds turns together when they come faster than the window looks.
    for scroll in [["down", 2.5, At(300, 200)], ["up", 1], ["right", 2], ["left", 1]] {
      flow.Scroll(scroll*)
      Sleep 50
    }
    SelfTest.Expect("The wheel, down, up, right and left", Trim(wheel), "-120 -120 -60 120 120 120 -120")

    Check("A drag that jumps", () => flow.Drag("LButton", At(100, 100), At(400, 300)), "down 100 100, up 400 300", 0, 1000, 2)
    Check("A drag that glides", () => flow.Drag("LButton", At(100, 100), At(400, 300), ["Shift"], 300, 500), "down 100 100, up 400 300", 300, 420, 30)
    SelfTest.Expect("Nothing is held after dragging", RoutInput.held.Count, 0)

    path := RoutPath("window", 500)
    loop 150
      path.Add((left + 100 + 2 * A_Index) "," (top + 50 + A_Index))
    Check("A drag along a path", () => flow.DragAlong("LButton", path), "down 102 51, up 400 200", 298, 420, 30)
    flow.MoveTo(At(200, 100))
    Check("A path from the cursor", () => flow.DragAlong("LButton", path, true), "down 200 100, up 498 249", 298, 420, 30)
    flow.MoveTo(At(10, 20))
    Check("A glide", () => flow.GlideTo(At(333, 222), 200, 500), "", 200, 260, 20)
    SelfTest.Expect("Where the glide ends", RoutValue.Text(RoutScreen.Mouse()), RoutValue.Text(RoutScreen.OnDesktop(At(333, 222))))

    for message, handler in handlers
      OnMessage(message, handler, 0)
    Thread "Interrupt", 17
    box.Destroy()

    Check(name, action, expected, atLeast, atMost, fewestMoves) {
      if !WinActive(box.Hwnd)
        throw Error("Another window got the focus")
      Sleep 100
      log := [], moves := 0
      from := Rout.Ticks()
      action()
      took := Rout.Ticks() - from
      Sleep 100
      text := ""
      for line in log
        text .= (A_Index > 1 ? ", " : "") line
      SelfTest.Say("Note    " name " took " Round(took) " ms, with " moves " moves")
      SelfTest.Expect(name, text, expected)
      SelfTest.Expect(name ": time", took >= atLeast && took <= atMost, true)
      SelfTest.Expect(name ": moves", moves >= fewestMoves, true)
    }
    Moved(*) {
      moves += 1
    }
    Pressed(wide, long, *) {
      log.Push("down " Place(long))
    }
    Released(wide, long, *) {
      log.Push("up " Place(long))
    }
    Turned(wide, *) {
      amount := wide >> 16 & 0xFFFF
      wheel .= (amount > 0x7FFF ? amount - 0x10000 : amount) " "
      return 0
    }
    Place(long) => (long & 0xFFFF) " " (long >> 16 & 0xFFFF)
  }

  static Typed(box, edit, name, action, expected) {
    if !WinActive(box.Hwnd)
      throw Error("Another window got the focus")
    edit.Value := ""
    edit.Focus()
    action()
    Sleep 200
    SelfTest.Expect(name, edit.Value, expected)
  }

  ; Windows has to read the options the way they were meant.
  static Options() {
    for text in ["plain", "two words", 'a "quote"', "C:\folder\", 'end\"', "", "\\server\x y\", "^HP: (\d+)$"] {
      line := "routd.exe " RoutTool.Quoted(text)
      list := DllCall("shell32\CommandLineToArgvW", "Str", line, "Int*", &count := 0, "Ptr")
      SelfTest.Expect("The option " text, count = 2 ? StrGet(NumGet(list, A_PtrSize, "Ptr")) : "(" count " parts)", text)
      DllCall("LocalFree", "Ptr", list)
    }
    values := RoutTool.ValuesIn("found=1`ntext=C:\\new\nline=2`n")
    SelfTest.Expect("An answer of routd", values["text"], "C:\new`nline=2")
  }

  ; Asks for something it doesn't know, so nothing on the screen is looked at.
  static Routd() {
    if !FileExist(A_ScriptDir "\routd.exe")
      return SelfTest.Say("Note    routd.exe isn't next to this script, so calling it wasn't checked")
    from := Rout.Ticks()
    answer := RoutTool.Run(SelfTest.NewFlow(), ["self-test"])
    SelfTest.Say("Note    routd answered in " Round(Rout.Ticks() - from) " ms")
    SelfTest.Expect("routd's exit code", answer.code, 2)
    SelfTest.Expect("routd's answer", answer.values.Has("error"), true)
  }

  static Finish(note := "") {
    if SelfTest.isFinished
      return
    SelfTest.isFinished := true
    RoutInput.ReleaseAll()
    if note != ""
      SelfTest.Say("BROKE   " note)
    report := "rout self-test: " SelfTest.passed " passed, " (note = "" ? SelfTest.failed : SelfTest.failed + 1) " failed`n"
    for line in SelfTest.lines
      report .= line "`n"
    file := FileOpen(A_Temp "\rout-selftest.txt", "w", "UTF-8")
    file.Write(report)
    file.Close()
    ; For a computer without anyone in front of it.
    if A_Args.Length && A_Args[1] = "--quiet"
      ExitApp SelfTest.failed || note != "" ? 1 : 0
    A_Clipboard := report
    MsgBox report "`nThis is on the clipboard now.", "rout self-test"
    ExitApp
  }
}
