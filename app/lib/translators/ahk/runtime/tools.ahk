; Finds images, text and colors with routd, which is in the same folder as the script.
class RoutTool {
  static program := A_ScriptDir "\routd.exe"

  ; The first of these images that is there. `names` is for the log, when there are several.
  static FindImage(flow, images, region, wait, names := "", way := "") {
    return RoutTool.Search(flow, RoutTool.ImageOptions(images), region, wait, names, way)
  }

  static ImageOptions(images) {
    options := ["find-image"]
    for image in images
      options.Push("--image", A_ScriptDir "\" image.file, "--tolerance", RoutValue.Text(image.tolerance))
    return options
  }

  ; The first of these patterns that fits. An empty one fits any text.
  static ReadText(flow, patterns, matchCase, region, wait, names := "", way := "") {
    return RoutTool.Search(flow, RoutTool.TextOptions(patterns, matchCase), region, wait, names, way)
  }

  static TextOptions(patterns, matchCase) {
    options := ["read-text"]
    for pattern in patterns
      options.Push("--text", pattern)
    if matchCase
      options.Push("--match-case")
    return options
  }

  ; The first of these colors that is there.
  static FindPixel(flow, pixels, region, wait, names := "", way := "") {
    return RoutTool.Search(flow, RoutTool.PixelOptions(pixels), region, wait, names, way)
  }

  static PixelOptions(pixels) {
    options := ["find-pixel"]
    for pixel in pixels
      options.Push("--color", pixel.color, "--tolerance", RoutValue.Text(pixel.tolerance))
    return options
  }

  ; The region of only this pixel.
  static Point(position) {
    x := Round(position.x), y := Round(position.y)
    return RoutRegion(x, y, x + 1, y + 1, position.from)
  }

  ; Nothing when it isn't found in time.
  static Search(flow, options, region, wait, names, way) {
    from := RoutTool.AddPlace(options, region, way)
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

  ; What a RoutWatch asks for, and what the positions it gets are measured from. `pace` is in ms.
  static Watching(options, region, way, pace) {
    from := RoutTool.AddPlace(options, region, way)
    ; The same as in clock.ahk.
    options.Push("--every", String(Max(Round(pace), 10)))
    return { options: options, from: from }
  }

  ; Without a region it looks at the whole main screen. `way` is how to take the picture, and nothing for the standard one.
  static AddPlace(options, region, way) {
    from := region ? region.from : "main"
    if region {
      place := from = "" || from = "window" ? "window" : from = "desktop" ? from : "screen:" from
      for index, side in region.numbers
        place .= (index = 1 ? ":" : ",") Round(side)
      options.Push("--region", place)
    }
    if way != ""
      options.Push("--capture", way)
    return from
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
