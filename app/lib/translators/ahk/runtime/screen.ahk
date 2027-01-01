; Places on the screen, always in real pixels.
class RoutScreen {
  ; AHK v2 lets Windows scale what it asks for on screens with another scaling. This turns that off, for the
  ; thread that is running.
  static UsePixels() {
    try DllCall("SetThreadDpiAwarenessContext", "Ptr", -3, "Ptr")
  }

  ; A position or region, measured from the whole desktop.
  static OnDesktop(vector) {
    if vector.from = "desktop"
      return vector
    corner := RoutScreen.CornerOf(vector.from)
    return RoutValue.Rebuilt(vector, (number, index) => number + corner[Mod(index - 1, 2) + 1], "desktop")
  }

  static CornerOf(from) {
    if from = "" || from = "window"
      return RoutScreen.WindowCorner()
    screen := RoutScreen.Named(from)
    return [screen.left, screen.top]
  }

  static Named(name) {
    for screen in RoutScreen.All(name != "main") {
      if screen.name == name
        return screen
    }
    throw TargetError("There is no screen " name)
  }

  ; Without the invisible border that Windows puts around a window. routd and the picker leave it out too.
  static WindowCorner() {
    window := RoutScreen.Focused()
    area := Buffer(16, 0)
    hasFrame := DllCall("dwmapi\DwmGetWindowAttribute", "Ptr", window, "UInt", 9, "Ptr", area, "UInt", 16) = 0
    if !hasFrame && !DllCall("GetWindowRect", "Ptr", window, "Ptr", area)
      throw TargetError("Windows doesn't say where the focused window of " RoutScreen.Program(window) " is")
    return [NumGet(area, 0, "Int"), NumGet(area, 4, "Int")]
  }

  ; Asked from Windows itself, since `WinExist("A")` leaves out windows that it counts as hidden. While the focus moves from
  ; one window to another, none has it for a moment. Nothing else runs in between, unlike with `Sleep`.
  static Focused() {
    start := A_TickCount
    loop {
      if window := DllCall("GetForegroundWindow", "Ptr")
        return window
      if A_TickCount - start >= 200
        throw TargetError("No window has the focus")
      DllCall("Sleep", "UInt", 10)
    }
  }

  ; Named like in rout, see `unique_names` in its `screen` library.
  static All(needsNames) {
    names := needsNames ? RoutScreen.FriendlyNames() : Map()
    main := MonitorGetPrimary()
    result := []
    taken := Map("main", 1, "window", 1, "desktop", 1)
    loop MonitorGetCount() {
      name := "main"
      if A_Index != main {
        base := Trim(names.Get(MonitorGetName(A_Index), ""))
        if base = ""
          base := "Screen " A_Index
        name := base
        number := 2
        while taken.Has(name)
          name := base " " number, number += 1
        taken[name] := 1
      }
      MonitorGet A_Index, &left, &top, &right, &bottom
      result.Push({ name: name, left: left, top: top, right: right, bottom: bottom })
    }
    return result
  }

  ; What the monitors call themselves, by the name Windows has for them (`\\.\DISPLAY1`).
  static FriendlyNames() {
    result := Map()
    if DllCall("GetDisplayConfigBufferSizes", "UInt", 2, "UInt*", &pathCount := 0, "UInt*", &modeCount := 0)
      return result
    paths := Buffer(72 * pathCount, 0)
    modes := Buffer(64 * modeCount, 0)
    if DllCall("QueryDisplayConfig", "UInt", 2, "UInt*", &pathCount, "Ptr", paths, "UInt*", &modeCount, "Ptr", modes, "Ptr", 0)
      return result
    loop pathCount {
      path := (A_Index - 1) * 72
      source := RoutScreen.DeviceInfo(1, 84, NumGet(paths, path, "Int64"), NumGet(paths, path + 8, "UInt"))
      target := RoutScreen.DeviceInfo(2, 420, NumGet(paths, path + 20, "Int64"), NumGet(paths, path + 28, "UInt"))
      if source && target
        result[StrGet(source.Ptr + 20, 32)] := StrGet(target.Ptr + 36, 64)
    }
    return result
  }

  static DeviceInfo(type, size, adapter, id) {
    info := Buffer(size, 0)
    NumPut("UInt", type, "UInt", size, "Int64", adapter, "UInt", id, info)
    return DllCall("DisplayConfigGetDeviceInfo", "Ptr", info) = 0 ? info : ""
  }

  static Mouse() {
    point := Buffer(8, 0)
    DllCall("GetCursorPos", "Ptr", point)
    return RoutPosition(NumGet(point, 0, "Int"), NumGet(point, 4, "Int"), "desktop")
  }

  ; Without a region, it's anywhere.
  static IsMouseAt(region, isInside := true) => !region || (RoutValue.ContainsPoint(region, RoutScreen.Mouse()) = isInside)

  static PixelColor(position) {
    at := RoutScreen.OnDesktop(position)
    return "#" StrLower(SubStr(PixelGetColor(Round(at.x), Round(at.y)), 3))
  }

  ; Nothing when the color isn't there in time. `tolerance` goes from 0 to 100 (anything), as for images.
  static FindPixel(flow, position, color, tolerance, wait) {
    most := Floor(765 * Min(Max(tolerance, 0), 100) / 100)
    isThere := flow.LookFor(wait, 10, () => RoutScreen.Difference(RoutScreen.PixelColor(position), color) <= most)
    return isThere ? { at: RoutValue.Settled(position) } : ""
  }

  static Difference(a, b) {
    result := 0
    loop 3
      result += Abs(RoutValue.PartOfColor(a, A_Index) - RoutValue.PartOfColor(b, A_Index))
    return result
  }

  ; The active window, or another one by its id

  static Title(id := "A") {
    try return WinGetTitle(id)
    return ""
  }
  static Program(id := "A") {
    try return WinGetProcessName(id)
    return ""
  }
  static WindowClass(id := "A") {
    try return WinGetClass(id)
    return ""
  }

  ; Whether the active window fits one of these.
  static IsActive(windows) {
    for window in windows
      if RoutScreen.Fits(window)
        return true
    return false
  }

  ; Everything set in it has to match.
  static Fits(window, id := "A") {
    for part, rule in window.OwnProps() {
      text := part = "title" ? RoutScreen.Title(id) : part = "exe" ? RoutScreen.Program(id) : RoutScreen.WindowClass(id)
      if !RoutScreen.Matches(text, rule*)
        return false
    }
    return true
  }

  ; `rules` as in a window, such as `["equals", "Error", false]`.
  static MatchesAny(text, rules) {
    for rule in rules
      if RoutScreen.Matches(text, rule*)
        return true
    return false
  }

  static Matches(text, compare, wanted, matchCase) {
    switch compare {
      case "equals": return RoutValue.Equal(text, wanted, matchCase)
      case "contains": return RoutValue.Contains(text, wanted, matchCase)
      case "startsWith": return RoutValue.StartsWith(text, wanted, matchCase)
      case "regex": return RegExMatch(text, (matchCase ? ")" : "i)") wanted) > 0
    }
  }
}
