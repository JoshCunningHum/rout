; Asks the running routd through its pipe, which is faster than starting routd.exe for each question.
class RoutPipe {
  ; The same as in routd's pipe.rs.
  static path := "\\.\pipe\routd-" EnvGet("USERNAME")

  ; Nothing when no routd is running, or when it's one that doesn't know this yet.
  static Ask(flow, options) {
    handle := RoutPipe.Open(flow)
    if !handle
      return ""
    list := ""
    for option in options
      list .= (A_Index > 1 ? "," : "") RoutLive.Json(String(option))
    request := '{"arguments":[' list '],"plain":true}`n'
    sent := Buffer(StrPut(request, "UTF-8"))
    StrPut(request, sent, "UTF-8")
    received := Buffer(0)
    from := Rout.Ticks()
    ; routd stops looking when the pipe closes, so the panic key ends a search too.
    try {
      if !DllCall("WriteFile", "Ptr", handle, "Ptr", sent, "UInt", sent.Size - 1, "UInt*", &count := 0, "Ptr", 0)
        return ""
      ; An empty line is the end of the answer. Without one, routd has closed the pipe.
      while received.Size < 2 || NumGet(received, received.Size - 2, "UShort") != 0x0A0A {
        if !DllCall("PeekNamedPipe", "Ptr", handle, "Ptr", 0, "UInt", 0, "Ptr", 0, "UInt*", &available := 0, "Ptr", 0)
          break
        if available {
          size := received.Size
          received.Size := size + available
          if !DllCall("ReadFile", "Ptr", handle, "Ptr", received.Ptr + size, "UInt", available, "UInt*", &count := 0, "Ptr", 0)
            break
          received.Size := size + count
          continue
        }
        flow.Check()
        ; Sleep can take 16 ms, and most answers are faster than that.
        Sleep Rout.Ticks() - from < 30 ? 0 : 1
      }
    } finally {
      DllCall("CloseHandle", "Ptr", handle)
    }
    ; The end of the text.
    received.Size += 1
    NumPut("UChar", 0, received, received.Size - 1)
    values := RoutTool.ValuesIn(StrGet(received, "UTF-8"))
    return values.Has("code") ? { code: Integer(values.Delete("code")), values: values } : ""
  }

  static Open(flow) {
    deadline := Rout.Ticks() + 50
    loop {
      ; To read and write. routd may see who asks, but can't act as them.
      handle := DllCall("CreateFileW", "Str", RoutPipe.path, "UInt", 0xC0000000, "UInt", 0, "Ptr", 0, "UInt", 3, "UInt", 0x110000, "Ptr", 0, "Ptr")
      if handle != -1
        return handle
      ; It's there, but is just letting someone else in.
      if A_LastError != 231 || Rout.Ticks() >= deadline
        return 0
      flow.Check()
      Sleep 0
    }
  }
}
