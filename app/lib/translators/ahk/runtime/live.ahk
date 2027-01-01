; How a script that rout runs talks to routd: a line for each thing that happens. See docs/design/running.md.
; Without this, a script works on its own.
class RoutLive {
  static isOn := false
  static output := ""
  static panicKey := ""
  ; Next to the folder of this version. In slow mode, it has the ms to wait after each node.
  static slowFile := A_ScriptDir "\..\slow"

  static Start(panicKey) {
    RoutLive.isOn := true
    RoutLive.panicKey := panicKey
    RoutLive.output := FileOpen("*", "w", "UTF-8-RAW")
    ; It has no window to show a mistake in, and nobody would close it.
    OnError((problem, *) => (RoutLive.Report("Script", problem), 1))
    ; routd is next to the AutoHotkey that runs this.
    SplitPath A_AhkPath, , &folder
    RoutTool.program := folder "\routd.exe"
    ; WM_APP and the number in routd's process.rs.
    OnMessage 0x8000 + 0x126F, (*) => (RoutLive.SayValues(), 0)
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
    key := RoutInput.PartsOf(RoutLive.panicKey)
    RoutLive.Say("ready " key.modifiers " " key.vk)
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

  static Report(what, problem, flow := "") {
    message := problem is Error ? problem.Message : "Something went wrong"
    if flow {
      about := RoutLive.AboutOf(flow, flow.step = "" ? flow.start.name : flow.step)
      RoutLive.Log("end", "error", flow, about, 0, message, RoutLive.More(flow, about))
    } else {
      RoutLive.Log("space", "error", "", "", 0, what ": " message)
    }
    RoutLive.Say("error " RegExReplace(what ": " message, "\s+", " "))
  }

  ; What the variables have, for trying out a node in rout. `variables` of a space has the id, name and type of each.
  static SayValues() {
    line := ""
    for space in Rout.spaces {
      if !space.HasOwnProp("variables")
        continue
      for variable in space.variables {
        value := space.%variable.name%
        ; Only a list tells true and false from numbers.
        if variable.type = "boolean" && value is Number
          value := RoutValue.Truth(value)
        line .= (line = "" ? "" : ",") RoutLive.Json(variable.id) ":" RoutLive.Json(value)
      }
    }
    RoutLive.Say("values {" line "}")
  }

  static Json(value) {
    switch RoutValue.TypeOf(value) {
      case "number", "boolean": return RoutValue.Text(value)
      case "text":
        value := StrReplace(StrReplace(value, "\", "\\"), '"', '\"')
        while RegExMatch(value, "[\x01-\x1F]", &found)
          value := StrReplace(value, found[], Format("\u{:04x}", Ord(found[])))
        return '"' value '"'
      case "list":
        items := ""
        for item in value
          items .= (A_Index > 1 ? "," : "") RoutLive.Json(item)
        return "[" items "]"
      case "dictionary":
        entries := ""
        for key, item in value
          entries .= (A_Index > 1 ? "," : "") "[" RoutLive.Json(key) "," RoutLive.Json(item) "]"
        return '{"type":"dictionary","entries":[' entries "]}"
      default:
        return '{"type":"' RoutValue.TypeOf(value) '","numbers":' RoutLive.Json(value.numbers) ',"from":' RoutLive.Json(value.from) "}"
    }
  }

  ; The log. `about` of a space has what only that needs, by step: the `node`, the `ways` it can go on, and what it
  ; `saves`. A Log node has its `message` there, since it does nothing in a script that works on its own.

  static AboutOf(flow, name) => flow.start.space.HasOwnProp("about") ? flow.start.space.about.Get(name, "") : ""

  static Began(flow) {
    if !RoutLive.isOn
      return
    about := RoutLive.AboutOf(flow, flow.start.name)
    trigger := flow.start.trigger
    text := trigger.HasOwnProp("watch") ? flow.start.space.%trigger.watch%.Says(trigger) : ""
    RoutLive.Log("start", "info", flow, about, 0, text, RoutLive.More(flow, about))
  }

  static Ended(flow, ms) {
    if RoutLive.isOn
      RoutLive.Log("end", "info", flow, "", ms, "")
  }

  ; After the last flow that was running, when the space is set to that.
  static Clear(space) {
    if RoutLive.isOn && space.HasOwnProp("clearsLog")
      RoutLive.Say("clear")
  }

  ; What a step did, and where it goes on. What it typed only shows when the line is hovered.
  static Did(flow, next, ms) {
    if !RoutLive.isOn || !(about := RoutLive.AboutOf(flow, flow.step))
      return
    space := flow.start.space
    if about.HasOwnProp("message") {
      message := about.message
      RoutLive.Log("message", about.level, flow, about, ms, message(space, flow), RoutLive.More(flow, about))
      return
    }
    note := flow.note
    if note = "" && about.HasOwnProp("saves") {
      owner := about.HasOwnProp("isParameter") ? flow.parameters : space
      note := about.saves (about.HasOwnProp("value") ? " = " RoutValue.Text(owner.%about.value%) : " changed")
    }
    if note = "" && about.HasOwnProp("ways")
      note := about.ways.Get(next, "")
    RoutLive.Log(about.HasOwnProp("isCall") ? "call" : "step", flow.hasFailed ? "warning" : "info", flow, about, ms, note, RoutLive.More(flow, about))
  }

  ; More about a line, for when it's hovered. `told` of a step has the start of a JSON object for each `flow.Show` in it.

  static Tell(flow, index, value) {
    if !RoutLive.isOn || !(about := RoutLive.AboutOf(flow, flow.step)) || StrLen(flow.told) > 20000
      return
    ; A script node can put anything in a variable, and a flow never stops because of the log.
    try flow.told .= (flow.told = "" ? "" : ",") "{" about.told[index] ',"value":' RoutLive.Brief(value) "}"
  }

  ; What routd says about a search.
  static Found(flow, values) {
    if !RoutLive.isOn
      return
    RoutLive.FellBack(values)
    for name, value in values
      flow.found .= (flow.found = "" ? "" : ",") RoutLive.Json(name) ":" RoutLive.Brief(value)
  }

  ; Says once why a picture was taken in the standard way instead.
  static FellBack(values) {
    static said := Map()
    reason := values.Get("instead", "")
    if !RoutLive.isOn || reason = "" || said.Has(reason)
      return
    said[reason] := 1
    RoutLive.Log("space", "warning", "", "", 0, "Desktop Duplication can't be used, so pictures are taken in the standard way: " reason)
  }

  static Brief(value) {
    if RoutValue.TypeOf(value) = "text"
      return RoutLive.Json(SubStr(value, 1, 2000))
    code := RoutLive.Json(value)
    return StrLen(code) <= 4000 ? code : RoutLive.Json(SubStr(RoutValue.Text(value), 1, 2000))
  }

  static More(flow, about) {
    if !about
      return ""
    line := '"window":{"app":' RoutLive.Brief(RoutScreen.Program()) ',"title":' RoutLive.Brief(RoutScreen.Title()) "}"
    if about.HasOwnProp("summary")
      line .= ',"summary":' RoutLive.Json(about.summary)
    if flow.told != ""
      line .= ',"told":[' flow.told "]"
    if flow.found != ""
      line .= ',"found":{' flow.found "}"
    return "{" line "}"
  }

  ; Pictures. routd takes them, and gives them to the next line of the flow.

  static Keep(flow, options) {
    if RoutLive.isOn && flow.start.space.HasOwnProp("id")
      options.Push("--keep", flow.start.space.id ":" flow.number)
  }

  ; Right before the mouse does something, so the picture shows what it was done to. Only once for a step. Nothing is where
  ; the mouse is, and `from` is where it starts, or true for where the mouse is.
  static Look(flow, at := "", from := "") {
    if !RoutLive.isOn || flow.hasLooked
      return
    flow.hasLooked := true
    ; When a place isn't there, what the step does next says so.
    try {
      line := "look " flow.number " " RoutLive.Place(at)
      if from
        line .= " " RoutLive.Place(IsObject(from) ? from : "")
      RoutLive.Say(line)
    }
  }

  static LookAlong(flow, path, corner) {
    if !RoutLive.isOn
      return
    start := path.At(0, corner), end := path.At(path.last, corner)
    RoutLive.Look(flow, RoutPosition(end[1], end[2], "desktop"), RoutPosition(start[1], start[2], "desktop"))
  }

  static Place(at) {
    place := RoutScreen.OnDesktop(at ? at : RoutScreen.Mouse())
    return Round(place.x) " " Round(place.y)
  }

  ; Slow mode. It's read after every node, so it can change while a flow runs.
  static Pace(flow) {
    if !RoutLive.isOn || !FileExist(RoutLive.slowFile) || !RoutLive.AboutOf(flow, flow.step)
      return
    ms := ""
    ; The app can be writing or deleting it right now.
    try ms := FileRead(RoutLive.slowFile)
    if IsInteger(ms)
      flow.Wait(Integer(ms))
  }

  ; What a flow does is as deep as the calls around it, and its start and end never are.
  ; `more` is JSON, and comes first. Both are written at once, since another flow can come in between.
  static Log(kind, level, flow, about, ms, text, more := "") {
    depth := flow && kind != "start" && kind != "end" ? flow.depth : 0
    text := StrReplace(StrReplace(SubStr(text, 1, 2000), "\", "\\"), "`r")
    node := about ? about.node : "-"
    RoutLive.Say((more = "" ? "" : "more " more "`n") "log " kind " " level " " (flow ? flow.number : 0) " " depth " " node " " Round(ms) " " StrReplace(text, "`n", "\n"))
  }

  ; routd stops all the others, and starts everything again after the next press.
  static Panic() {
    RoutInput.ReleaseAll()
    RoutLive.Say("panic")
    ExitApp
  }
}
