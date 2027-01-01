; Starts flows. Every key has one check for all spaces, since Windows drops a keyboard hook that takes too long.
class Rout {
  static isOn := true
  ; Goes up to stop every flow that is running.
  static round := 1
  static spaces := []
  ; By key: the triggers in order, the flows that wait for it, and what the last press is for.
  static triggers := Map()
  static waiting := Map()
  static chosen := Map()

  static Start(spaces, panicKey, isLive := false) {
    if isLive
      RoutLive.Start(panicKey)
    SendMode "Event"
    SetKeyDelay -1, -1
    SetMouseDelay -1
    CoordMode "Mouse", "Screen"
    CoordMode "Pixel", "Screen"
    RoutScreen.UsePixels()
    ; Holding a key down repeats it, which would soon be too many for the default.
    A_MaxHotkeysPerInterval := 1000
    ; Tells keys held by the user from keys held by a script.
    InstallKeybdHook
    Persistent
    OnExit (*) => RoutInput.ReleaseAll()

    Rout.spaces := spaces
    for space in spaces {
      RoutOverlay.Prepare(space)
      for index, trigger in space.triggers {
        start := { space: space, trigger: trigger, name: "t" index, isRunning: false, rest: trigger.HasOwnProp("rest") ? trigger.rest : [] }
        if trigger.HasOwnProp("schedule") {
          RoutClock.Start(start)
          continue
        }
        if trigger.HasOwnProp("watch") {
          space.%trigger.watch%.starts.Push(start)
          continue
        }
        Rout.AddKey(trigger.key)
        Rout.triggers[trigger.key].Push(start)
      }
      for key in space.waits
        Rout.AddKey(key)
    }
    for key in Rout.triggers {
      HotIf ObjBindMethod(Rout, "Wants", key)
      Rout.Register(key, ObjBindMethod(Rout, "Press", key))
    }
    HotIf
    RoutWatch.Start()
    if panicKey != ""
      ; The scripts of the other spaces have to see it too.
      Rout.Register(panicKey, ObjBindMethod(Rout, "Panic"), isLive ? "~$" : "$")
    if isLive
      RoutLive.Ready()
  }

  static AddKey(key) {
    if Rout.triggers.Has(key)
      return
    Rout.triggers[key] := []
    Rout.waiting[key] := []
  }

  ; `$` keeps a script's own key presses from starting it. A flow can wait for the key it was started with, so
  ; one key needs several threads.
  static Register(key, action, prefix := "$") {
    try
      Hotkey prefix key, action, "On T50"
    catch Any as problem
      Rout.Report("The key " key " can't be used", problem)
  }

  ; Whether anything wants this key. If not, the active app gets it.
  static Wants(key, *) {
    Rout.chosen[key] := ""
    if !Rout.isOn
      return false
    ; The next key of a sequence isn't the first one of another.
    if RoutSequence.input && !InStr(key, "Button")
      return false
    try {
      RoutScreen.UsePixels()
      options := []
      isSequence := false
      waiting := Rout.waiting[key]
      loop waiting.Length {
        waiter := waiting[-A_Index]
        if !waiter.isDone && RoutScreen.IsMouseAt(waiter.region, waiter.isInside) {
          options.Push(waiter)
          if !waiter.rest.Length
            break
          isSequence := true
        }
      }
      ; A flow that waits for only this key gets it right away.
      if !options.Length || isSequence {
        for start in Rout.triggers[key] {
          ; After the first one, only longer ones can still matter.
          if options.Length && !start.rest.Length || !Rout.CanStart(start)
            continue
          options.Push(start)
          isSequence := isSequence || start.rest.Length > 0
        }
      }
      if !options.Length
        return false
      Rout.chosen[key] := isSequence ? { options: options } : options[1]
      return true
    }
    return false
  }

  static CanStart(start) => start.space.IsActive() && (start.trigger.when = "" || start.space.%start.trigger.when%())

  static Press(key, *) {
    chosen := Rout.chosen[key]
    Rout.chosen[key] := ""
    if chosen && chosen.HasOwnProp("options")
      chosen := RoutSequence.Read(chosen.options, key)
    if !chosen
      return
    if chosen.HasOwnProp("isDone")
      chosen.isDone := true
    else if !chosen.isRunning
      RoutFlow(chosen).Run()
  }

  static Panic(*) {
    if RoutLive.isOn
      RoutLive.Panic()
    Rout.isOn := !Rout.isOn
    Rout.round += 1
    RoutSequence.Stop()
    RoutInput.ReleaseAll()
    TrayTip Rout.isOn ? "Running again" : "Stopped", "rout"
  }

  static Report(what, problem, flow := "") {
    if RoutLive.isOn {
      RoutLive.Report(what, problem, flow)
      return
    }
    TrayTip problem is Error ? problem.Message : "Something went wrong", what
  }

  ; In ms, and exact. A_TickCount only changes every 10 to 16 ms.
  static Ticks() {
    static frequency := 0
    if !frequency
      DllCall("QueryPerformanceFrequency", "Int64*", &frequency)
    DllCall("QueryPerformanceCounter", "Int64*", &count := 0)
    return count / frequency * 1000
  }
}

; Ends a flow, whatever is connected to the step.
class RoutUnexpected extends Error {
}

; Ends a flow without an error.
class RoutStop {
}
