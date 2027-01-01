; A space with safety settings.
class SelfTestSafe {
  static title := "Safe"
  static region := ""
  static unexpected := "something else"
  static ClickRegion() => this.region
  static IsUnexpected(title) => RoutScreen.MatchesAny(title, [["startsWith", this.unexpected, false]])
}

; A space that looks at one pixel in the background.
class SelfTestWatched {
  static title := "Watched"
  static color := "#3366cc"
  static way := ""
  static IsActive() => true
  static o1() => RoutTool.Watching(RoutTool.PixelOptions([{ color: this.color, tolerance: 1 }]), RoutTool.Point(RoutPosition(30, 30, "desktop")), this.way, 20)
}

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
    Rout.DefineProp("Report", { Call: (self, what, problem, flow := "") => SelfTest.problems.Push(what ": " (problem is Error ? problem.Message : "?")) })
    SetTimer () => SelfTest.Finish("It took too long and was stopped"), -120000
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
    SelfTest.Attempt("Programs", () => SelfTest.Programs())
    SelfTest.Attempt("Script nodes", () => SelfTest.Scripts())
    SelfTest.Attempt("Files", () => SelfTest.Files())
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
    SelfTest.Later(30, () => SelfTest.StartParameter(2))
    SelfTest.StartParameter(1)
    SelfTest.Expect("Two flows in a function have their own values", Trim(ParameterSpace.v_trace), "b(1, 2) a(3, 4)")
  }

  static StartParameter(index) => RoutFlow({ space: ParameterSpace, trigger: ParameterSpace.triggers[index], isRunning: false }).Run()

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

  static Sequence(name, keys, expected) {
    SelfTest.SendLater(keys)
    Sleep 1500
    SelfTest.Trace(name, expected)
  }
  static SendLater(keys) {
    for index, key in keys
      SelfTest.Later(100 * index, SelfTest.Send.Bind(SelfTest, key))
  }

  static Times() {
    TriggerSpace.v_n := 5
    Sleep 2500
    TriggerSpace.v_n := 0
    trace := Trim(TriggerSpace.v_trace)
    SelfTest.Expect("Every second, while its guard holds: " trace, trace = "time time" || trace = "time time time", true)
    TriggerSpace.v_trace := ""

    soon := DateAdd(A_Now, 2, "Seconds")
    from := Rout.Ticks()
    SelfTest.Expect("A flow waits for a time", SelfTest.NewFlow().WaitForTime({ once: soon }, 4000), true)
    took := Rout.Ticks() - from
    SelfTest.Expect("It took " Round(took) " ms", took > 900 && took < 2200, true)
    SelfTest.Expect("A time that is over", SelfTest.NewFlow().WaitForTime({ once: "20200101000000" }, -1), false)
    SelfTest.Expect("A time that doesn't come soon enough", SelfTest.NewFlow().WaitForTime({ every: 60000 }, 50), false)

    gap := 40
    clock := RoutClock({ every: () => gap })
    gap := 5000
    Sleep 60
    SelfTest.Expect("The first interval", clock.IsDue(), true)
    left := clock.Left()
    SelfTest.Expect("Another interval counts from the next one: " left, left > 4000 && left <= 5000, true)
    SelfTest.Expect("The shortest interval", RoutClock({ every: 0 }).Left() >= 9, true)

    ; Today's is over, or it would be tomorrow.
    past := FormatTime(DateAdd(A_Now, -2, "Minutes"), "HHmm")
    later := RoutClock({ daily: past, days: "1234567" })
    SelfTest.Expect("The next day", later.next > A_Now && DateDiff(later.next, A_Now, "Minutes") >= 1430, true)
    weekday := RoutClock({ daily: past, days: FormatTime(A_Now, "WDay") })
    SelfTest.Expect("The same day next week", DateDiff(weekday.next, A_Now, "Days") >= 6, true)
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

    SelfTest.Sequence("Two keys in a row", ["{F13}", "{F14}"], "long")
    SelfTest.Sequence("Three keys, with a modifier", ["{F13}", "{F15}", "^{F16}"], "longer")
    SelfTest.Later(600, () => SelfTest.Trace("A short sequence waits for a longer one", ""))
    SelfTest.Sequence("The short one runs after the pause", ["{F13}"], "short")
    SelfTest.Sequence("A wrong key ends a sequence, and starts its own trigger", ["{F13}", "{F22}"], "short second")
    SelfTest.Sequence("A sequence can start again", ["{F13}", "{F13}", "{F14}"], "short long")
    SelfTest.Sequence("Without its modifier, the last key is a wrong one", ["{F13}", "{F15}", "{F16}"], "short")
    SelfTest.SendLater(["{F18}", "{F19}"])
    SelfTest.Send("{F17}")
    Sleep 600
    SelfTest.Trace("A flow waits for a sequence", "both")

    SelfTest.Attempt("Times", () => SelfTest.Times())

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
      SelfTest.Attempt("Focus", () => SelfTest.Focus(box))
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

  static Focus(box) {
    flow := SelfTest.NewFlow()
    other := Gui("+AlwaysOnTop -DPIScale", "rout other window")
    other.Show("x0 y0 w200 h100")
    WinWaitActive(other.Hwnd, , 3)
    RoutWindow.Focus(flow, [{ title: ["equals", "not there", false] }, { title: ["equals", "Rout self-test", false], class: ["contains", "gui", false] }], 0)
    SelfTest.Expect("Focus the second way to find a window", WinActive("A"), box.Hwnd)
    RoutWindow.Focus(flow, [{ title: ["equals", "rout other window", true] }], 0)
    SelfTest.Expect("Focus another window", WinActive("A"), other.Hwnd)
    SelfTest.Fails("A window that isn't there", () => RoutWindow.Focus(flow, [{ title: ["equals", "not there", false] }], 60))
    SelfTest.Expect("The same with something connected to Failed", flow.Attempt(RoutWindow, "Focus", flow, [{ title: ["equals", "not there", false] }], 0), false)
    RoutWindow.FocusScreen(flow, "main")
    SelfTest.Expect("Focus the window in front on the main screen", WinActive("A"), other.Hwnd)
    other.Hide()
    RoutWindow.FocusScreen(flow, "main")
    SelfTest.Expect("Focus the next one when that is gone", WinActive("A"), box.Hwnd)
    SelfTest.Fails("A screen that isn't there", () => RoutWindow.FocusScreen(flow, "not there"))
    other.Destroy()
    WinActivate box.Hwnd
  }

  ; In an empty window, which writes down what it gets.
  static Mouse() {
    box := Gui("+AlwaysOnTop -DPIScale", "rout self-test")
    box.Show("w700 h400")
    WinActivate box.Hwnd
    if !WinWaitActive(box.Hwnd, , 3)
      throw Error("The window of the self-test didn't get the focus, so the mouse wasn't used")
    log := [], moves := 0, wheel := ""
    ; OnMessage misses a press that comes right after a move. This sees every message of the window.
    watcher := CallbackCreate(Watch, "Fast", 6)
    DllCall("comctl32\SetWindowSubclass", "Ptr", box.Hwnd, "Ptr", watcher, "UPtr", 1, "UPtr", 0)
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

    ; Only the left half may be clicked.
    SelfTestSafe.region := RoutRegion(left, top, left + 350, top + 400)
    safe := RoutFlow({ space: SelfTestSafe, trigger: { first: "" }, isRunning: false })
    Check("A click in the click region", () => safe.Click("LButton", 1, At(100, 100)), "down 100 100, up 100 100", 0, 500, 0)
    Check("A click outside of it", () => safe.Click("LButton", 2, At(500, 100)), "", 0, 500, 0)
    Check("A drag that would end outside", () => safe.Drag("LButton", At(100, 100), At(500, 100)), "", 0, 500, 0)
    Check("A button that goes down outside", () => safe.ButtonDown("LButton", At(500, 100)), "", 0, 500, 0)
    SelfTestSafe.unexpected := "ROUT self"
    SelfTest.Fails("A click with an unexpected window", () => safe.Click("LButton", 1, At(100, 100)))
    SelfTest.Fails("It can't be caught", () => safe.Attempt(safe, "CheckWindow"))
    SelfTestSafe.unexpected := "something else"
    safe.CheckWindow()

    DllCall("comctl32\RemoveWindowSubclass", "Ptr", box.Hwnd, "Ptr", watcher, "UPtr", 1)
    box.Destroy()
    CallbackFree watcher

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
    Watch(id, message, wide, long, *) {
      switch message {
        case 0x200: moves += 1
        ; The second one is a press that Windows takes for a double click.
        case 0x201, 0x203: log.Push("down " Place(long))
        case 0x202: log.Push("up " Place(long))
        case 0x20A, 0x20E:
          amount := wide >> 16 & 0xFFFF
          wheel .= (amount > 0x7FFF ? amount - 0x10000 : amount) " "
          return 0
      }
      return DllCall("comctl32\DefSubclassProc", "Ptr", id, "UInt", message, "Ptr", wide, "Ptr", long, "Ptr")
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

  ; Only things that end by themselves, or that this started.
  static Programs() {
    flow := SelfTest.NewFlow()
    Output := (shell, command, wait := -1) => RoutProgram.Command(flow, shell, command, true, wait, true)
    SelfTest.Formula("What PowerShell writes", () => Output("powershell", "Write-Output 'a `"b`" é 😀'"), 'a "b" é 😀')
    SelfTest.Formula("What cmd writes", () => Output("cmd", 'echo a "b c" & echo d'), 'a "b c" `r`nd')
    SelfTest.Formula("More than a pipe holds", () => StrLen(Output("powershell", "'x' * 200000")), 200000)
    SelfTest.Fails("A command that fails", () => Output("cmd", "exit 3"))
    SelfTest.Fails("Two lines for cmd", () => Output("cmd", "echo a`necho b"))
    from := Rout.Ticks()
    SelfTest.Fails("A command that takes too long", () => Output("cmd", "ping -n 20 127.0.0.1", 500))
    SelfTest.Expect("It was ended in time", Rout.Ticks() - from < 1500, true)
    Sleep 100
    SelfTest.Expect("Nothing it started is left", ProcessExist("ping.exe"), 0)
    from := Rout.Ticks()
    RoutProgram.Command(flow, "cmd", "ping -n 2 127.0.0.1", true, 0, false)
    SelfTest.Expect("A command that isn't waited for", Rout.Ticks() - from < 500, true)

    file := A_Temp "\rout self-test arguments.txt"
    if FileExist(file)
      FileDelete file
    code := "[IO.File]::WriteAllLines('" file "', [string[]]$args)"
    script := A_Temp "\rout self-test.ps1"
    if FileExist(script)
      FileDelete script
    FileAppend code, script
    args := ["two words", 'a "quote"', "C:\folder\", "&calc"]
    RoutProgram.Open(flow, "powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, args*], A_Temp, true)
    SelfTest.Expect("Open a program with arguments, and wait", RTrim(FileRead(file, "UTF-8"), "`r`n"), RoutValue.Join(args, "`r`n"))
    FileDelete file
    FileDelete script
    SelfTest.Fails("A program that isn't there", () => RoutProgram.Open(flow, "C:\not there.exe", [], "", false))
    SelfTest.Fails("Quotes for a batch file", () => RoutProgram.Open(flow, "C:\a.bat", ['" & calc'], "", false))
    for url in ["file:///C:/Windows", "calc.exe", "javascript:alert(1)", "https://", "http://a`nb"]
      SelfTest.Fails("The address " url, RoutProgram.OpenUrl.Bind(RoutProgram, url))

    copy := A_Temp "\rout-selftest-ping.exe"
    FileCopy A_WinDir "\System32\PING.EXE", copy, true
    loop 3
      Run '"' copy '" -n 60 127.0.0.1', , "Hide"
    Sleep 300
    RoutProgram.Close("equals", "ROUT-selftest-ping.exe", false)
    Sleep 200
    count := 0
    for process in RoutProgram.All()
      count += process.name = "rout-selftest-ping.exe"
    SelfTest.Expect("Close the first one", count, 2)
    RoutProgram.Close("contains", "out-selftest-pin", true)
    Sleep 200
    SelfTest.Expect("Close every one", ProcessExist("rout-selftest-ping.exe"), 0)
    SelfTest.Fails("Close a program that isn't running", () => RoutProgram.Close("equals", "rout-selftest-ping.exe", false))
    SelfTest.Fails("Close a program without a name", () => RoutProgram.Close("contains", "", true))
    FileDelete copy
  }

  static Scripts() {
    start := { space: ScriptSpace, trigger: ScriptSpace.triggers[1], isRunning: false }
    SelfTest.problems := []
    RoutFlow(start).Run()
    SelfTest.Expect("What a script node changed", Trim(ScriptSpace.v_trace), "12 two`nlines true (3, 4) 2 #ff8800 {sum: 3, b: 5}")
    SelfTest.Expect("Mistakes in it", SelfTest.problems.Length ? SelfTest.problems[1] : "", "")
    for name, value in Map("n", "x", "on", 5, "items", Map(), "stats", Map("a", "x"), "spot", 1, "tint", "red")
      SelfTest.Fails("The wrong type for vars." name, ((name, value) => ScriptSpace.vars.%name% := value).Bind(name, value))
  }

  ; In a new folder of its own.
  static Files() {
    home := A_Temp "\rout self-test " A_TickCount
    RoutFile.CreateFolder(home "\a\b")
    SelfTest.Expect("Create folders", DirExist(home "\a\b") != "", true)
    file := home "\a\one.txt"
    RoutFile.Write(file, "é 😀`n", false)
    RoutFile.Write(file, "two", true)
    SelfTest.Expect("Write and add", RoutFile.Read(file), "é 😀`ntwo")
    RoutFile.Write(file, "new", false)
    SelfTest.Expect("Replace what's in it", RoutFile.Read(file), "new")
    for encoding in ["UTF-8", "UTF-16", "UTF-8-RAW", "CP1252"] {
      other := home "\" encoding ".txt"
      FileAppend "é1", other, encoding
      ; The last one depends on the language of Windows.
      if encoding != "CP1252" || DllCall("GetACP") = 1252
        SelfTest.Formula("Read " encoding, RoutFile.Read.Bind(RoutFile, other), "é1")
    }
    FileAppend "", home "\empty.txt"
    SelfTest.Formula("Read an empty file", () => RoutFile.Read(home "\empty.txt"), "")

    RoutFile.Copy(file, home "\two.txt", false)
    SelfTest.Expect("Copy a file", RoutFile.Read(home "\two.txt"), "new")
    SelfTest.Fails("Copy over something", () => RoutFile.Copy(file, home "\two.txt", false))
    RoutFile.Write(file, "newer", false)
    RoutFile.Copy(file, home "\two.txt", true)
    SelfTest.Expect("Copy over something that may go", RoutFile.Read(home "\two.txt"), "newer")
    RoutFile.Move(home "\two.txt", home "\a\b", false)
    SelfTest.Expect("Move a file to a folder", FileExist(home "\a\b\two.txt") != "" && !FileExist(home "\two.txt"), true)
    RoutFile.Copy(home "\a", home "\c", false)
    SelfTest.Expect("Copy a folder", FileExist(home "\c\b\two.txt") != "", true)
    RoutFile.Move(home "\c", home "\d", false)
    SelfTest.Expect("Move a folder", FileExist(home "\d\b\two.txt") != "" && !FileExist(home "\c"), true)
    SelfTest.Fails("A folder into itself", () => RoutFile.Copy(home "\a", home "\a\b\a", false))
    SelfTest.Fails("A file onto itself", () => RoutFile.Move(file, home "\a\b\..\ONE.txt", true))
    SelfTest.Expect("It's still there", RoutFile.Read(file), "newer")

    RoutFile.Delete(home "\a\b\..\one.txt", true)
    SelfTest.Expect("Delete a file", FileExist(file), "")
    RoutFile.Delete(home "\a", false)
    SelfTest.Expect("A folder goes to the Recycle Bin", FileExist(home "\a"), "")
    for path in ["", "  ", "a.txt", "..\a.txt", home "\*", home "\?.txt", "\\.\C:", "C:", "\Windows", home "\not there"]
      SelfTest.Fails("Delete " path, RoutFile.Delete.Bind(RoutFile, path, false))
    ; Only looks at the path, so nothing can go wrong here.
    for path in ["C:\", "C:/", "c:\Windows\..", "\\server\share\", "\\server"]
      SelfTest.Expect("A whole drive: " path, RoutFile.IsDrive(RoutFile.Exact(path)) > 0, true)
    SelfTest.Expect("Not a whole drive", RoutFile.IsDrive(RoutFile.Exact(home)), 0)
    RoutFile.Delete(home, true)
    SelfTest.Expect("Delete a folder", FileExist(home), "")
  }

  ; Asks for something it doesn't know, so nothing on the screen is looked at.
  static Routd() {
    found := RoutTool.Found({ code: 0, values: RoutTool.ValuesIn("x=12`ny=34`ntext=Play") }, "main")
    SelfTest.Expect("Where routd found something", RoutValue.Text(found.at.x) " " RoutValue.Text(found.at.y) " " found.at.from " " found.text, "12 34 main Play")
    SelfTest.Expect("When it found nothing", RoutTool.Found({ code: 1, values: Map() }, "main"), "")
    SelfTest.Fails("When it couldn't look", () => RoutTool.Found({ code: 2, values: Map("error", "No screen") }, "main"))
    if !FileExist(A_ScriptDir "\routd.exe")
      return SelfTest.Say("Note    routd.exe isn't next to this script, so calling it wasn't checked")
    from := Rout.Ticks()
    answer := RoutTool.Run(SelfTest.NewFlow(), ["self-test"])
    SelfTest.Say("Note    routd answered in " Round(Rout.Ticks() - from) " ms")
    SelfTest.Expect("routd's exit code", answer.code, 2)
    SelfTest.Expect("routd's answer", answer.values.Has("error"), true)
    ; That one keeps running, so now there is a pipe.
    from := Rout.Ticks()
    other := RoutPipe.Ask(SelfTest.NewFlow(), ["self-test", "é `"two`"\"])
    SelfTest.Say("Note    Its pipe answered in " Round(Rout.Ticks() - from, 1) " ms")
    SelfTest.Expect("The pipe gives the same answer", other ? other.code " " other.values["error"] : "nothing", answer.code " " answer.values["error"])
    SelfTest.Attempt("Pixels", () => SelfTest.Pixels())
  }

  static Pixels() {
    flow := SelfTest.NewFlow()
    box := Gui("+AlwaysOnTop -DPIScale -Caption", "rout pixels")
    box.BackColor := "3366CC"
    box.Show("x0 y0 w200 h100 NoActivate")
    Sleep 200
    point := RoutTool.Point(RoutPosition(30, 30, "desktop")), area := RoutRegion(0, 0, 150, 80, "desktop")
    wrong := { color: "#00ff00", tolerance: 0 }, near := { color: "#3367cc", tolerance: 1 }
    try {
      for way in ["", "duplication"] {
        name := way = "" ? "Standard" : "Desktop Duplication"
        found := RoutTool.FindPixel(flow, [wrong, near], point, 500, "", way)
        SelfTest.Expect(name ": the second color", found ? found.which " " RoutValue.Text(found.at.x) : "nothing", "2 30")
        SelfTest.Expect(name ": in an area", RoutTool.FindPixel(flow, [near], area, 0, "", way) != "", true)
        SelfTest.Expect(name ": a color that isn't there", RoutTool.FindPixel(flow, [wrong], area, 0, "", way), "")
        options := RoutTool.PixelOptions([near])
        RoutTool.AddPlace(options, area, way)
        values := RoutTool.Run(flow, options).values
        SelfTest.Say("Note    " name ": " values.Get("capturems", "?") " ms for a picture" (values.Has("instead") ? ". Not used: " values["instead"] : ""))

        SelfTestWatched.way := way
        box.BackColor := "3366CC"
        watch := RoutWatch(SelfTestWatched, "o1")
        SelfTest.Expect(name ": nothing is known before the first look", watch.Is(0) || watch.Is(1), false)
        SelfTest.Expect(name ": it sees the color", SelfTest.Sees(watch, 1), true)
        box.BackColor := "00FF00"
        SelfTest.Expect(name ": it sees that it's gone", SelfTest.Sees(watch, 0), true)
        SelfTestWatched.color := "#00ff00"
        SelfTest.Expect(name ": it looks for another color", SelfTest.Sees(watch, 1), true)
        SelfTestWatched.color := "#3366cc"
        watch.Close()
      }
    } finally {
      box.Destroy()
    }
  }

  static Sees(watch, which) {
    deadline := Rout.Ticks() + 3000
    while Rout.Ticks() < deadline {
      watch.Tend()
      if watch.Is(which)
        return true
      Sleep 20
    }
    return false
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
