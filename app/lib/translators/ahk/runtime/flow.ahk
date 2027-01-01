; One run of a trigger. Each step is a method of its space, and gives the next one: `s5`, `exit x1` to leave a
; function, or nothing to end.
class RoutFlow {
  static count := 0

  __New(start) {
    this.start := start
    this.number := ++RoutFlow.count
    this.round := Rout.round
    this.step := ""
    ; What the step has to say in the log, and whether something in it went wrong.
    this.note := ""
    this.hasFailed := false
    ; What only shows for a line of the log that is hovered. See RoutLive.
    this.told := ""
    this.found := ""
    this.hasLooked := false
    ; How many calls the step is in.
    this.depth := 0
    ; Where each exit of a function goes on, the loops that are running, and what the parameters of the function are, for each
    ; call. A trigger inside of a function has its own parameters, and each run a copy, since a step can set them.
    this.calls := [{ exits: Map(), loops: [], parameters: start.trigger.HasOwnProp("parameters") ? start.trigger.parameters.Clone() : "" }]
  }

  parameters => this.calls[-1].parameters

  Run() {
    space := this.start.space
    this.start.isRunning := true
    space.running += 1
    from := Rout.Ticks()
    try {
      RoutLive.Began(this)
      RoutScreen.UsePixels()
      RoutOverlay.Show(space)
      link := this.start.trigger.first
      while link != ""
        link := this.Follow(link)
      RoutLive.Ended(this, Rout.Ticks() - from)
    } catch RoutStop {
      RoutInput.ReleaseAll()
    } catch Any as problem {
      RoutInput.ReleaseAll()
      Rout.Report(space.title ": " space.steps.Get(this.step, "trigger"), problem, this)
    } finally {
      this.start.isRunning := false
      space.running -= 1
      ; One that was paused by this one still goes on.
      if !space.running {
        RoutOverlay.Hide(space)
        RoutLive.Clear(space)
      }
    }
  }

  Follow(link) {
    this.Check()
    this.CheckWindow()
    if SubStr(link, 1, 5) = "exit " {
      if this.calls.Length = 1
        return ""
      return this.calls.Pop().exits.Get(SubStr(link, 6), "")
    }
    this.step := link
    this.depth := this.calls.Length - 1
    this.note := ""
    this.hasFailed := false
    this.told := ""
    this.found := ""
    this.hasLooked := false
    from := Rout.Ticks()
    next := this.start.space.%link%(this)
    RoutLive.Did(this, next, Rout.Ticks() - from)
    if next != ""
      RoutLive.Pace(this)
    return next
  }

  ; Around the formulas of a live script, for the log. It gives back what it gets.
  Show(index, value, isTruth := false) {
    RoutLive.Tell(this, index, isTruth ? RoutValue.Truth(value) : value)
    return value
  }

  ; The panic key stops a flow here.
  Check() {
    if this.round != Rout.round
      throw RoutStop()
  }

  ; Only for a space that has a rule for it.
  CheckWindow() {
    space := this.start.space
    if !space.HasOwnProp("IsUnexpected") || !WinExist("A")
      return
    title := RoutScreen.Title()
    if space.IsUnexpected(title)
      throw RoutUnexpected("Stopped by an unexpected window: " title)
  }

  ; Whether a button can go down there, or where the mouse is. Outside of the click region of the space, it's skipped.
  MayPress(at := "") {
    this.Check()
    this.CheckWindow()
    space := this.start.space
    if !space.HasOwnProp("ClickRegion") || RoutValue.ContainsPoint(space.ClickRegion(), at ? at : RoutScreen.Mouse())
      return true
    this.note := "Skipped, since it's outside of the click region"
    this.hasFailed := true
    return false
  }

  Enter(link, exits, parameters := "") {
    this.calls.Push({ exits: exits, loops: [], parameters: parameters })
    return link
  }

  ; Loops

  LoopAt(id) {
    for index, one in this.calls[-1].loops
      if one.id = id
        return index
    return 0
  }

  IsLooping(id) => this.LoopAt(id) > 0

  ; Without `turns`, it goes on until something else ends it.
  StartLoop(id, turns := "") {
    this.calls[-1].loops.Push({ id: id, left: turns })
  }

  ; Whether there is another turn. The loops inside of this one are over.
  Turn(id) {
    loops := this.calls[-1].loops
    at := this.LoopAt(id)
    loops.Length := at
    if loops[at].left = ""
      return true
    if loops[at].left > 0 {
      loops[at].left -= 1
      return true
    }
    loops.Length := at - 1
    return false
  }

  TurnWhile(id, isTrue) {
    if at := this.LoopAt(id)
      this.calls[-1].loops.Length := at - 1
    if isTrue
      this.StartLoop(id)
    return isTrue
  }

  ; Waiting

  Wait(ms) {
    deadline := Rout.Ticks() + ms
    loop {
      this.Check()
      left := deadline - Rout.Ticks()
      if left <= 0
        return
      ; Sleep can take 16 ms longer than asked, so the last part is waited out.
      Sleep left > 32 ? Integer(Min(left - 16, 50)) : -1
    }
  }

  ; What `look` gives, as soon as that is something. -1 goes on forever, and 0 only looks once.
  LookFor(ms, pause, look) {
    deadline := Rout.Ticks() + ms
    loop {
      this.Check()
      if found := look()
        return found
      if ms >= 0 && Rout.Ticks() >= deadline
        return ""
      this.Wait(pause)
    }
  }

  ; For what can fail, when something is connected to that. What it gives is in `result`.
  Attempt(tool, name, options*) {
    this.result := ""
    try {
      this.result := tool.%name%(options*)
      return true
    } catch RoutStop as stop {
      throw stop
    } catch RoutUnexpected as problem {
      throw problem
    } catch Any as problem {
      this.note := problem is Error ? problem.Message : "Something went wrong"
      this.hasFailed := true
      return false
    }
  }

  ; For a trigger in the middle of a flow. False when the time is up. -1 is forever, and 0 only checks if it's held.
  ; `rest` has the keys that come after it in a sequence, which can't be held.
  WaitFor(key, ms, region := "", isInside := true, rest := []) {
    if ms = 0
      return !rest.Length && RoutInput.IsHeld(key) && RoutScreen.IsMouseAt(region, isInside)
    waiter := { isDone: false, region: region, isInside: isInside, rest: rest }
    waiting := Rout.waiting[key]
    waiting.Push(waiter)
    deadline := Rout.Ticks() + ms
    try {
      while !waiter.isDone && (ms < 0 || Rout.Ticks() < deadline) {
        this.Check()
        Sleep 1
      }
    } finally {
      for index, other in waiting {
        if other = waiter {
          waiting.RemoveAt(index)
          break
        }
      }
    }
    return waiter.isDone
  }

  WaitForTime(schedule, ms) {
    clock := RoutClock(schedule)
    ; One that never comes would keep the flow here.
    return clock.next != "" && this.LookFor(ms, 5, () => clock.IsDue()) != ""
  }

  ; Keyboard

  ; Every key is a list with what is held for it: `["Ctrl", "s"]`. `timings` has a hold and a gap for each key.
  Press(keys, hold, gap, timings := "") {
    for index, key in keys {
      this.Check()
      pressed := []
      for name in key
        if RoutInput.Down(name)
          pressed.Push(name)
      this.Wait(timings ? timings[index][1] : hold)
      loop pressed.Length
        RoutInput.Up(pressed[-A_Index])
      if index < keys.Length
        this.Wait(timings ? timings[index][2] : gap)
    }
  }

  KeysDown(keys) {
    this.Check()
    for key in keys
      for name in key
        RoutInput.Down(name)
  }

  KeysUp(keys) {
    this.Check()
    loop keys.Length {
      key := keys[-A_Index]
      loop key.Length
        RoutInput.Up(key[-A_Index])
    }
  }

  Type(text, gap) {
    text := StrReplace(text, "`r")
    at := 1
    while at <= StrLen(text) {
      this.Check()
      ; An emoji takes two places.
      size := Ord(SubStr(text, at)) > 0xFFFF ? 2 : 1
      character := SubStr(text, at, size)
      SendEvent character = "`n" ? "{Enter}" : character = "`t" ? "{Tab}" : "{Raw}" character
      at += size
      if at <= StrLen(text)
        this.Wait(gap)
    }
  }

  Paste(text) {
    if text = ""
      return
    this.Check()
    before := ClipboardAll()
    try {
      A_Clipboard := ""
      A_Clipboard := text
      if !ClipWait(1)
        throw Error("The clipboard is in use")
      SendEvent "^v"
      ; The app reads the clipboard a moment later.
      this.Wait(300)
    } finally {
      A_Clipboard := before
    }
  }

  ; Mouse

  MoveTo(position) {
    this.Check()
    RoutLive.Look(this, position, true)
    this.note := RoutValue.Text(position)
    at := RoutScreen.OnDesktop(position)
    RoutMotion.Place(at.x, at.y)
  }

  ; In a straight line, with `rate` steps in a second.
  GlideTo(position, ms, rate) {
    this.Check()
    RoutLive.Look(this, position, true)
    from := RoutScreen.Mouse()
    to := RoutScreen.OnDesktop(position)
    last := Max(1, Round(ms * rate / 1000))
    RoutMotion.Along(this, last, rate, index => [from.x + (to.x - from.x) * index / last, from.y + (to.y - from.y) * index / last])
  }

  MoveAlong(path, isFromCursor := false) {
    this.Check()
    corner := path.Corner(isFromCursor)
    RoutLive.LookAlong(this, path, corner)
    RoutMotion.Along(this, path.last, path.rate, index => path.At(index, corner))
  }

  ; `from` is nothing to start where the mouse is. Without `ms`, it jumps.
  Drag(button, from, to, modifiers := [], ms := 0, rate := 0) {
    this.Check()
    ; Pressing can activate or move a window, so it's measured before that.
    to := RoutScreen.OnDesktop(to)
    RoutLive.Look(this, to, from ? from : true)
    if from
      this.MoveTo(from)
    if !this.MayPress() || !this.MayPress(to)
      return
    held := this.HoldAll(modifiers)
    RoutInput.Down(button)
    if ms {
      this.GlideTo(to, ms, rate)
    } else {
      ; Many programs only see a drag when the mouse moves a little first.
      this.Wait(30)
      start := RoutScreen.Mouse()
      far := Max(Abs(to.x - start.x), Abs(to.y - start.y), 1)
      share := Min(8 / far, 1)
      RoutMotion.Place(start.x + (to.x - start.x) * share, start.y + (to.y - start.y) * share)
      this.Wait(30)
      this.MoveTo(to)
    }
    this.Wait(30)
    this.LetGo(button, held)
  }

  DragAlong(button, path, isFromCursor := false, modifiers := []) {
    this.Check()
    corner := path.Corner(isFromCursor)
    RoutLive.LookAlong(this, path, corner)
    RoutMotion.Place(path.At(0, corner)*)
    end := path.At(path.last, corner)
    if !this.MayPress() || !this.MayPress(RoutPosition(end[1], end[2], "desktop"))
      return
    held := this.HoldAll(modifiers)
    RoutInput.Down(button)
    RoutMotion.Along(this, path.last, path.rate, index => path.At(index, corner))
    this.LetGo(button, held)
  }

  LetGo(button, held) {
    RoutInput.Up(button)
    loop held.Length
      RoutInput.Up(held[-A_Index])
  }

  ; `amount` is in turns of the wheel. They are sent one by one, since games often only look once in each picture they draw.
  Scroll(direction, amount, at := "", modifiers := []) {
    RoutLive.Look(this, at)
    if at
      this.MoveTo(at)
    held := this.HoldAll(modifiers)
    while amount > 0 {
      this.Check()
      RoutMotion.Wheel(direction, Min(amount, 1))
      amount -= 1
      if amount > 0
        this.Wait(20)
    }
    loop held.Length
      RoutInput.Up(held[-A_Index])
  }

  ; `at` is nothing to click where the mouse is.
  Click(button, count, at := "", modifiers := [], hold := 0, gap := 0) {
    RoutLive.Look(this, at)
    if at
      this.MoveTo(at)
    held := this.HoldAll(modifiers)
    count := Round(count)
    loop count {
      if !this.MayPress()
        break
      RoutInput.Down(button)
      this.Wait(hold)
      RoutInput.Up(button)
      if A_Index < count
        this.Wait(gap)
    }
    loop held.Length
      RoutInput.Up(held[-A_Index])
  }

  ButtonDown(button, at := "", modifiers := []) {
    RoutLive.Look(this, at)
    if at
      this.MoveTo(at)
    if !this.MayPress()
      return
    held := this.HoldAll(modifiers)
    RoutInput.Down(button)
    loop held.Length
      RoutInput.Up(held[-A_Index])
  }

  ButtonUp(button, at := "", modifiers := []) {
    RoutLive.Look(this, at)
    if at
      this.MoveTo(at)
    this.Check()
    held := this.HoldAll(modifiers)
    RoutInput.Up(button)
    loop held.Length
      RoutInput.Up(held[-A_Index])
  }

  ; Only the ones that weren't held yet.
  HoldAll(names) {
    held := []
    for name in names
      if RoutInput.Down(name)
        held.Push(name)
    return held
  }
}
