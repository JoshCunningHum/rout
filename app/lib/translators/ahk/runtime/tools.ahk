; Finds images and reads text with routd, which is in the same folder as the script.
class RoutTool {
  static program := A_ScriptDir "\routd.exe"

  static FindImage(flow, file, region, tolerance, wait) {
    options := ["find-image", "--image", A_ScriptDir "\" file, "--tolerance", RoutValue.Text(tolerance)]
    return RoutTool.Search(flow, options, region, wait)
  }

  static ReadText(flow, pattern, matchCase, region, wait) {
    options := ["read-text"]
    if pattern != ""
      options.Push("--text", pattern)
    if matchCase
      options.Push("--match-case")
    return RoutTool.Search(flow, options, region, wait)
  }

  ; Nothing when it isn't found in time. Without a region it looks at the whole main screen.
  static Search(flow, options, region, wait) {
    from := region ? region.from : "main"
    if region {
      place := from = "" || from = "window" ? "window" : from = "desktop" ? from : "screen:" from
      for index, number in region.numbers
        place .= (index = 1 ? ":" : ",") Round(number)
      options.Push("--region", place)
    }
    options.Push("--wait", String(wait))
    answer := RoutTool.Run(flow, options)
    if answer.code = 1
      return ""
    if answer.code != 0
      throw Error(answer.values.Get("error", "routd stopped with code " answer.code))
    x := answer.values.Get("x", ""), y := answer.values.Get("y", "")
    return {
      at: x = "" || y = "" ? "" : RoutPosition(Number(x), Number(y), from = "" ? "window" : from),
      text: answer.values.Get("text", "")
    }
  }

  ; Without a window, and in a way that the panic key can end.
  static Run(flow, options) {
    file := RoutTool.program
    if !FileExist(file)
      throw Error("routd.exe has to be in the same folder as this script")
    line := RoutTool.Quoted(file)
    for option in options
      line .= " " RoutTool.Quoted(option)

    is64 := A_PtrSize = 8
    security := Buffer(is64 ? 24 : 12, 0)
    NumPut("UInt", security.Size, security)
    NumPut("Int", 1, security, is64 ? 16 : 8)
    if !DllCall("CreatePipe", "Ptr*", &reading := 0, "Ptr*", &writing := 0, "Ptr", security, "UInt", 0)
      throw OSError()
    DllCall("SetHandleInformation", "Ptr", reading, "UInt", 1, "UInt", 0)
    ; STARTF_USESTDHANDLES, then the handles for output and errors.
    startup := Buffer(is64 ? 104 : 68, 0)
    NumPut("UInt", startup.Size, startup)
    NumPut("UInt", 0x100, startup, is64 ? 60 : 44)
    NumPut("Ptr", writing, "Ptr", writing, startup, is64 ? 88 : 60)
    process := Buffer(is64 ? 24 : 16, 0)
    ; CREATE_NO_WINDOW
    isStarted := DllCall("CreateProcessW", "Str", file, "Str", line, "Ptr", 0, "Ptr", 0, "Int", true, "UInt", 0x08000000, "Ptr", 0, "Str", A_ScriptDir, "Ptr", startup, "Ptr", process)
    problem := A_LastError
    DllCall("CloseHandle", "Ptr", writing)
    if !isStarted {
      DllCall("CloseHandle", "Ptr", reading)
      throw OSError(problem)
    }
    handle := NumGet(process, 0, "Ptr")
    DllCall("CloseHandle", "Ptr", NumGet(process, A_PtrSize, "Ptr"))

    parts := []
    size := 0
    try {
      ; The end of the program counts and not the end of the pipe: `routd serve` can keep that open.
      loop {
        hasEnded := DllCall("WaitForSingleObject", "Ptr", handle, "UInt", 0) = 0
        while DllCall("PeekNamedPipe", "Ptr", reading, "Ptr", 0, "UInt", 0, "Ptr", 0, "UInt*", &available := 0, "Ptr", 0) && available {
          part := Buffer(available, 0)
          if !DllCall("ReadFile", "Ptr", reading, "Ptr", part, "UInt", available, "UInt*", &count := 0, "Ptr", 0) || !count
            break
          parts.Push({ data: part, size: count })
          size += count
        }
        if hasEnded
          break
        flow.Check()
        Sleep 1
      }
      DllCall("GetExitCodeProcess", "Ptr", handle, "UInt*", &code := 0)
    } catch Any as problem {
      DllCall("TerminateProcess", "Ptr", handle, "UInt", 1)
      throw problem
    } finally {
      DllCall("CloseHandle", "Ptr", handle)
      DllCall("CloseHandle", "Ptr", reading)
    }

    all := Buffer(size + 1, 0)
    at := 0
    for part in parts {
      DllCall("RtlMoveMemory", "Ptr", all.Ptr + at, "Ptr", part.data, "UPtr", part.size)
      at += part.size
    }
    return { code: code, values: RoutTool.ValuesIn(StrGet(all, "UTF-8")) }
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
