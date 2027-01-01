; When a time trigger is due. A schedule is `{ every: 30000 }`, also with a function that gives the ms, `{ daily: "1800", days: "23456" }` with 1 for
; Sunday, or `{ once: "20270131180000" }`.
class RoutClock {
  __New(schedule) {
    this.schedule := schedule
    this.latest := 1000
    this.isWrong := false
    ; In ms of `Rout.Ticks` for `every`, and otherwise as AHK writes a time. Nothing when it never comes.
    this.next := schedule.HasOwnProp("every") ? Rout.Ticks() + this.Interval() : this.FindNext()
  }

  ; Asked for each interval, since its formula can give something else by then.
  Interval() {
    every := this.schedule.every
    if IsObject(every) {
      try {
        every := every()
        this.latest := every
        this.isWrong := false
      } catch Any as problem {
        ; Said once, until it works again. It goes on with the interval it had.
        if !this.isWrong
          Rout.Report("The interval of a time trigger", problem)
        this.isWrong := true
        every := this.latest
      }
    }
    return Max(every, 10)
  }

  FindNext() {
    if this.schedule.HasOwnProp("once")
      return this.schedule.once != "" && this.schedule.once > A_Now ? this.schedule.once : ""
    ; Today's can be over already.
    loop 8 {
      day := DateAdd(A_Now, A_Index - 1, "Days")
      time := SubStr(day, 1, 8) this.schedule.daily "00"
      if time > A_Now && InStr(this.schedule.days, FormatTime(time, "WDay"))
        return time
    }
    return ""
  }

  ; How long to wait before looking again. The computer can sleep or get another time, so that is never long.
  Left() {
    if this.next = ""
      return ""
    left := this.schedule.HasOwnProp("every") ? this.next - Rout.Ticks() : DateDiff(this.next, A_Now, "Seconds") * 1000 - A_MSec
    return Integer(Min(Max(Ceil(left), 1), 30000))
  }

  ; True once for each time.
  IsDue() {
    if this.next = ""
      return false
    if this.schedule.HasOwnProp("every") {
      late := Rout.Ticks() - this.next
      if late < 0
        return false
      ; What was missed isn't made up for.
      interval := this.Interval()
      this.next += interval * (1 + Floor(late / interval))
      return true
    }
    late := DateDiff(A_Now, this.next, "Seconds")
    if late < 0
      return false
    this.next := this.FindNext()
    ; Nobody expects the one of 18:00 when the computer wakes up in the morning.
    return late < 60
  }

  ; For a trigger that starts flows.
  static Start(start) {
    clock := RoutClock(start.trigger.schedule)
    Plan()

    Plan() {
      left := clock.Left()
      if left != ""
        SetTimer(Look, -left)
    }
    Look() {
      isDue := clock.IsDue()
      Plan()
      if !isDue || !Rout.isOn || start.isRunning
        return
      RoutScreen.UsePixels()
      ; In a thread of its own, so a long flow doesn't keep the clock from going on.
      try {
        if Rout.CanStart(start)
          SetTimer(() => RoutFlow(start).Run(), -1)
      }
    }
  }
}
