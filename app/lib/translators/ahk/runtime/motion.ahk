; How the mouse gets somewhere, and the wheel. Everything here is in pixels on the desktop.
class RoutMotion {
  ; Real mouse input, since some games don't notice a cursor that is only put somewhere.
  static Step(x, y) {
    left := SysGet(76), top := SysGet(77), width := SysGet(78), height := SysGet(79)
    ; Windows counts to 65536 over all screens. This is the middle of the pixel.
    across := Integer((2 * (Round(x) - left) + 1) * 32768 / width)
    down := Integer((2 * (Round(y) - top) + 1) * 32768 / height)
    DllCall("mouse_event", "UInt", 0xC001, "Int", across, "Int", down, "UInt", 0, "UPtr", 0)
  }

  ; Where it has to end up, to the pixel.
  static Place(x, y) {
    RoutMotion.Step(x, y)
    if !DllCall("SetCursorPos", "Int", Round(x), "Int", Round(y))
      throw Error("The mouse can't be moved")
  }

  ; Goes through the points 0 to `last`, `rate` of them in a second. It follows the clock, so when it can't keep
  ; up, it skips points instead of slowing down. `pointAt` gives `[x, y]`.
  static Along(flow, last, rate, pointAt) {
    start := Rout.Ticks()
    index := -1
    loop {
      flow.Check()
      next := Min(Floor((Rout.Ticks() - start) * rate / 1000), last)
      if next = last {
        RoutMotion.Place(pointAt(last)*)
        return
      }
      if next > index
        RoutMotion.Step(pointAt(next)*)
      index := next
      RoutMotion.Pause((index + 1) * 1000 / rate - (Rout.Ticks() - start))
      ; Lets other flows and the panic key in.
      Sleep -1
    }
  }

  ; Sleep takes at least 10 ms, and a path has a point every 2 ms. This timer of Windows is exact enough.
  static Pause(ms) {
    static timer := DllCall("CreateWaitableTimerExW", "Ptr", 0, "Ptr", 0, "UInt", 2, "UInt", 0x1F0003, "Ptr")
    if ms <= 0
      return
    ms := Min(ms, 10)
    ; Counted in 100 ns, and below 0 means from now.
    if timer && DllCall("SetWaitableTimer", "Ptr", timer, "Int64*", -Ceil(ms * 10000), "Int", 0, "Ptr", 0, "Ptr", 0, "Int", 0)
      DllCall("WaitForSingleObject", "Ptr", timer, "UInt", 100)
    else
      DllCall("Sleep", "UInt", Ceil(ms))
  }

  ; `turns` can be a part of one, such as 0.5.
  static Wheel(direction, turns) {
    isSideways := direction = "left" || direction = "right"
    amount := Round(turns * 120) * (direction = "down" || direction = "left" ? -1 : 1)
    DllCall("mouse_event", "UInt", isSideways ? 0x1000 : 0x800, "Int", 0, "Int", 0, "Int", amount, "UPtr", 0)
  }
}

; A recorded path. `from` is what it's measured from.
class RoutPath {
  __New(from, rate) {
    this.from := from
    this.rate := rate
    this.numbers := []
  }

  ; In several parts, since AHK limits how long a line can be.
  Add(points) {
    for number in StrSplit(points, ",")
      this.numbers.Push(Integer(number))
  }

  last => this.numbers.Length // 2 - 1

  ; Where point 0 0 is. Only asked once for each run, so it doesn't matter when the window moves along.
  Corner(isFromCursor) {
    if !isFromCursor
      return RoutScreen.OnDesktop(RoutPosition(0, 0, this.from))
    mouse := RoutScreen.Mouse()
    return RoutPosition(mouse.x - this.numbers[1], mouse.y - this.numbers[2], "desktop")
  }

  At(index, corner) => [corner.x + this.numbers[2 * index + 1], corner.y + this.numbers[2 * index + 2]]
}
