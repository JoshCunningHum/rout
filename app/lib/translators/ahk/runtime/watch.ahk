; Keeps looking at the screen for the triggers behind a Find node, and for On screen. routd looks in the background and only
; answers when something changed, so a key never has to wait for it. See docs/design/detection.md, In the background.
class RoutWatch {
  static all := []

  ; `name` is the method of the space that says what to look for, which can change with the variables in it.
  __New(space, name) {
    this.space := space
    this.name := name
    this.handle := 0
    this.received := Buffer(0)
    this.asked := ""
    this.from := ""
    ; Which one is there, 0 for none, and nothing while that isn't known.
    this.which := ""
    this.found := ""
    ; What it was when the triggers in `starts` were last looked at.
    this.last := 0
    this.starts := []
    this.isReading := false
    this.due := 0
    this.said := Map()
    RoutWatch.all.Push(this)
  }

  static Start() {
    if RoutWatch.all.Length
      SetTimer(ObjBindMethod(RoutWatch, "Tend"), 30)
  }

  static Tend() {
    RoutScreen.UsePixels()
    for watch in RoutWatch.all
      watch.Tend()
  }

  Tend() {
    now := Rout.Ticks()
    if now >= this.due {
      this.due := now + 200
      isNeeded := false
      try isNeeded := Rout.isOn && this.space.IsActive()
      if isNeeded
        this.Ask()
      else
        this.Close()
    }
    this.Update()
    this.Fire()
  }

  ; Asks again when it has to look for something else. What is known stays until the next answer.
  Ask() {
    try {
      plan := this.space.%this.name%()
      asked := ""
      for option in plan.options
        asked .= option "`n"
      if this.handle && asked == this.asked
        return
      this.Hang()
      this.handle := RoutPipe.Open()
      if !this.handle {
        RoutWatch.StartTool()
        return
      }
      if !RoutPipe.Send(this.handle, plan.options) {
        this.Hang()
        return
      }
      this.asked := asked
      this.from := plan.from
    } catch Any as problem {
      this.Close()
      this.Report(problem)
    }
  }

  ; routd isn't running yet.
  static StartTool() {
    static next := 0
    if Rout.Ticks() < next
      return
    next := Rout.Ticks() + 5000
    if !FileExist(RoutTool.program)
      throw Error("routd.exe has to be in the same folder as this script")
    RoutProcess.Run("", RoutTool.program, RoutTool.Quoted(RoutTool.program) " serve", { folder: A_ScriptDir, isHidden: true, wait: 0, hasOutput: false })
  }

  ; routd stops looking when the pipe closes.
  Hang() {
    handle := this.handle
    this.handle := 0
    this.received := Buffer(0)
    if handle
      DllCall("CloseHandle", "Ptr", handle)
  }

  Close() {
    this.Hang()
    this.which := ""
  }

  ; Takes what routd said since the last time. It never waits, since a key can be waiting for this.
  Update() {
    if this.isReading || !this.handle
      return
    this.isReading := true
    try {
      loop
        count := RoutPipe.Read(this)
      until count <= 0
      if answer := RoutPipe.Take(this)
        this.Learn(answer)
      if count < 0 {
        this.Close()
        ; Not right away, when it's because of a mistake.
        this.due := Rout.Ticks() + 2000
      }
    } finally {
      this.isReading := false
    }
  }

  Learn(answer) {
    RoutLive.FellBack(answer.values)
    try {
      found := RoutTool.Found(answer, this.from)
      if found
        this.found := found
      this.which := found ? found.which : 0
    } catch Any as problem {
      this.which := ""
      this.Report(problem)
    }
  }

  ; Whether this one is there. 0 is for none of them, and nothing holds while it isn't known.
  Is(which) {
    this.Update()
    return this.which != "" && this.which = which
  }

  ; Starts the flows for what has just appeared. While it isn't known, nothing did.
  Fire() {
    if this.which = "" || this.which = this.last
      return
    this.last := this.which
    for start in this.starts
      if start.trigger.which = this.which && !start.isRunning
        RoutWatch.Begin(start)
  }

  ; In a thread of its own, so a long flow doesn't keep the others from looking.
  static Begin(start) {
    try {
      if Rout.CanStart(start)
        SetTimer(() => RoutFlow(start).Run(), -1)
    }
  }

  ; For the log.
  Says(trigger) {
    what := trigger.HasOwnProp("name") ? trigger.name " found" : "Found"
    return this.found && this.found.at ? what " at " RoutValue.Text(this.found.at) : what
  }

  ; Once for each mistake, since the next look is soon.
  Report(problem) {
    message := problem is Error ? problem.Message : "Something went wrong"
    if this.said.Has(message)
      return
    this.said[message] := 1
    Rout.Report(this.space.title ": watching the screen", problem)
  }
}
