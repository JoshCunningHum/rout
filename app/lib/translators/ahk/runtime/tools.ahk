; Finds images and reads text with routd, which is in the same folder as the script.
class RoutTool {
  static program := A_ScriptDir "\routd.exe"

  ; The first of these images that is there. `names` is for the log, when there are several.
  static FindImage(flow, images, region, wait, names := "") {
    options := ["find-image"]
    for image in images
      options.Push("--image", A_ScriptDir "\" image.file, "--tolerance", RoutValue.Text(image.tolerance))
    return RoutTool.Search(flow, options, region, wait, names)
  }

  ; The first of these patterns that fits. An empty one fits any text.
  static ReadText(flow, patterns, matchCase, region, wait, names := "") {
    options := ["read-text"]
    for pattern in patterns
      options.Push("--text", pattern)
    if matchCase
      options.Push("--match-case")
    return RoutTool.Search(flow, options, region, wait, names)
  }

  ; Nothing when it isn't found in time. Without a region it looks at the whole main screen.
  static Search(flow, options, region, wait, names) {
    from := region ? region.from : "main"
    if region {
      place := from = "" || from = "window" ? "window" : from = "desktop" ? from : "screen:" from
      for index, side in region.numbers
        place .= (index = 1 ? ":" : ",") Round(side)
      options.Push("--region", place)
    }
    options.Push("--wait", String(wait))
    RoutLive.Keep(flow, options)
    answer := RoutTool.Run(flow, options)
    RoutLive.Found(flow, answer.values)
    found := RoutTool.Found(answer, from)
    ; The text itself only shows when the line is hovered.
    what := found && names ? names[found.which] " found" : "Found"
    flow.note := !found ? "Not found" : found.at ? what " at " RoutValue.Text(found.at) : what
    return found
  }

  ; What an answer of routd says, with the position from the corner of `from`.
  static Found(answer, from) {
    if answer.code = 1
      return ""
    if answer.code != 0
      throw Error(answer.values.Get("error", "routd stopped with code " answer.code))
    x := answer.values.Get("x", ""), y := answer.values.Get("y", "")
    return {
      at: x = "" || y = "" ? "" : RoutPosition(Number(x), Number(y), from = "" ? "window" : from),
      text: answer.values.Get("text", ""),
      ; routd counts from 0.
      which: Integer(answer.values.Get("which", 0)) + 1
    }
  }

  static Run(flow, options) {
    file := RoutTool.program
    if !FileExist(file)
      throw Error("routd.exe has to be in the same folder as this script")
    if answer := RoutPipe.Ask(flow, options)
      return answer
    ; This also starts the one that keeps running.
    line := RoutTool.Quoted(file)
    for option in options
      line .= " " RoutTool.Quoted(option)
    answer := RoutProcess.Run(flow, file, line, { folder: A_ScriptDir, isHidden: true, wait: -1, hasOutput: true, hasErrors: true })
    return { code: answer.code, values: RoutTool.ValuesIn(StrGet(answer.output, "UTF-8")) }
  }

  ; One `name=value` for each line, with `\n` for a line break and `\\` for a backslash.
  static ValuesIn(text) {
    values := Map()
    for line in StrSplit(text, "`n", "`r") {
      at := InStr(line, "=")
      if !at
        continue
      value := StrReplace(SubStr(line, at + 1), "\\", Chr(1))
      values[SubStr(line, 1, at - 1)] := StrReplace(StrReplace(value, "\n", "`n"), Chr(1), "\")
    }
    return values
  }

  ; So one option stays one option, whatever is in it.
  static Quoted(text) {
    text := RegExReplace(text, '(\\*)"', '$1$1\"')
    return '"' RegExReplace(text, "(\\+)$", "$1$1") '"'
  }
}
