; Asks the running routd through its pipe, which is faster than starting routd.exe for each question.
class RoutPipe {
  ; The same as in routd's pipe.rs.
  static path := "\\.\pipe\routd-" EnvGet("USERNAME")

  ; Nothing when no routd is running, or when it's one that doesn't know this yet.
  static Ask(flow, options) {
    handle := RoutPipe.Open(flow)
    if !handle
      return ""
    reader := { handle: handle, received: Buffer(0) }
    answer := ""
    from := Rout.Ticks()
    ; routd stops looking when the pipe closes, so the panic key ends a search too.
    try {
      if !RoutPipe.Send(handle, options)
        return ""
      while !answer {
        count := RoutPipe.Read(reader)
        if count {
          answer := RoutPipe.Take(reader)
          if count < 0
            break
          continue
        }
        flow.Check()
        ; Sleep can take 16 ms, and most answers are faster than that.
        Sleep Rout.Ticks() - from < 30 ? 0 : 1
      }
    } finally {
      DllCall("CloseHandle", "Ptr", handle)
    }
    return answer
  }

  ; Without a flow, it only tries once.
  static Open(flow := "") {
    deadline := Rout.Ticks() + 50
    loop {
      ; To read and write. routd may see who asks, but can't act as them.
      handle := DllCall("CreateFileW", "Str", RoutPipe.path, "UInt", 0xC0000000, "UInt", 0, "Ptr", 0, "UInt", 3, "UInt", 0x110000, "Ptr", 0, "Ptr")
      if handle != -1
        return handle
      ; It's there, but is just letting someone else in.
      if A_LastError != 231 || !flow || Rout.Ticks() >= deadline
        return 0
      flow.Check()
      Sleep 0
    }
  }

  static Send(handle, options) {
    list := ""
    for option in options
      list .= (A_Index > 1 ? "," : "") RoutLive.Json(String(option))
    request := '{"arguments":[' list '],"plain":true}`n'
    sent := Buffer(StrPut(request, "UTF-8"))
    StrPut(request, sent, "UTF-8")
    return DllCall("WriteFile", "Ptr", handle, "Ptr", sent, "UInt", sent.Size - 1, "UInt*", &count := 0, "Ptr", 0)
  }

  ; Adds what is there to what was `received`, without waiting. Gives how much that was, and -1 when routd has closed the pipe.
  static Read(reader) {
    if !DllCall("PeekNamedPipe", "Ptr", reader.handle, "Ptr", 0, "UInt", 0, "Ptr", 0, "UInt*", &available := 0, "Ptr", 0)
      return -1
    if !available
      return 0
    received := reader.received
    size := received.Size
    received.Size := size + available
    isRead := DllCall("ReadFile", "Ptr", reader.handle, "Ptr", received.Ptr + size, "UInt", available, "UInt*", &count := 0, "Ptr", 0)
    received.Size := size + (isRead ? count : 0)
    return isRead ? count : -1
  }

  ; Takes out the newest whole answer, and the older ones with it. Each ends with an empty line.
  static Take(reader) {
    received := reader.received
    at := received.Size - 2
    while at >= 0 && NumGet(received, at, "UShort") != 0x0A0A
      at -= 1
    if at < 0
      return ""
    left := Buffer(received.Size - at - 2)
    if left.Size
      DllCall("RtlMoveMemory", "Ptr", left, "Ptr", received.Ptr + at + 2, "UPtr", left.Size)
    ; The end of the text.
    NumPut("UChar", 0, received, at)
    answers := StrSplit(StrGet(received, "UTF-8"), "`n`n")
    reader.received := left
    values := RoutTool.ValuesIn(answers[-1])
    return values.Has("code") ? { code: Integer(values.Delete("code")), values: values } : ""
  }
}
