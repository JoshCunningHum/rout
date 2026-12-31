; Runs a program and reads what it writes, in a way that the panic key can end.
class RoutProcess {
  ; `options`: `folder` to start in, `isHidden`, `hasOutput`, `hasErrors` to get those too, `wait` in ms with -1 for
  ; as long as it takes, and `isWhole` to end what it started as well when the time is up. Gives nothing for `wait` 0.
  static Run(flow, file, line, options) {
    is64 := A_PtrSize = 8
    handles := []
    startup := Buffer(is64 ? 104 : 68, 0)
    NumPut("UInt", startup.Size, startup)
    process := Buffer(is64 ? 24 : 16, 0)
    reading := 0, job := 0, handle := 0
    isDone := false
    try {
      if options.hasOutput {
        security := Buffer(is64 ? 24 : 12, 0)
        NumPut("UInt", security.Size, security)
        NumPut("Int", 1, security, is64 ? 16 : 8)
        if !DllCall("CreatePipe", "Ptr*", &reading, "Ptr*", &writing := 0, "Ptr", security, "UInt", 0)
          throw OSError()
        handles.Push(writing)
        DllCall("SetHandleInformation", "Ptr", reading, "UInt", 1, "UInt", 0)
        ; Nothing to read from, and a place for errors that nobody looks at.
        nothing := DllCall("CreateFileW", "Str", "NUL", "UInt", 0xC0000000, "UInt", 3, "Ptr", security, "UInt", 3, "UInt", 0, "Ptr", 0, "Ptr")
        handles.Push(nothing)
        ; STARTF_USESTDHANDLES, then the handles for input, output and errors.
        NumPut("UInt", 0x100, startup, is64 ? 60 : 44)
        NumPut("Ptr", nothing, "Ptr", writing, "Ptr", options.HasOwnProp("hasErrors") ? writing : nothing, startup, is64 ? 80 : 56)
      }
      ; CREATE_NO_WINDOW or CREATE_NEW_CONSOLE. With CREATE_SUSPENDED, it can't start anything before it's in the job.
      isWhole := options.HasOwnProp("isWhole") && options.wait != 0
      flags := (options.isHidden ? 0x08000000 : 0x10) | (isWhole ? 4 : 0)
      if !DllCall("CreateProcessW", "Str", file, "Str", line, "Ptr", 0, "Ptr", 0, "Int", options.hasOutput, "UInt", flags, "Ptr", 0, "Str", options.folder, "Ptr", startup, "Ptr", process)
        throw OSError()
      handle := NumGet(process, 0, "Ptr"), thread := NumGet(process, A_PtrSize, "Ptr")
      handles.Push(thread)
      if isWhole {
        job := DllCall("CreateJobObjectW", "Ptr", 0, "Ptr", 0, "Ptr")
        DllCall("AssignProcessToJobObject", "Ptr", job, "Ptr", handle)
        DllCall("ResumeThread", "Ptr", thread)
      }
      while handles.Length
        DllCall("CloseHandle", "Ptr", handles.Pop())
      if options.wait = 0 {
        isDone := true
        return ""
      }

      deadline := Rout.Ticks() + options.wait
      parts := []
      size := 0
      ; The end of the program counts and not the end of the pipe: `routd serve` can keep that open.
      loop {
        hasEnded := DllCall("WaitForSingleObject", "Ptr", handle, "UInt", 0) = 0
        while reading && DllCall("PeekNamedPipe", "Ptr", reading, "Ptr", 0, "UInt", 0, "Ptr", 0, "UInt*", &available := 0, "Ptr", 0) && available {
          part := Buffer(available, 0)
          if !DllCall("ReadFile", "Ptr", reading, "Ptr", part, "UInt", available, "UInt*", &count := 0, "Ptr", 0) || !count
            break
          parts.Push({ data: part, size: count })
          size += count
        }
        if hasEnded
          break
        flow.Check()
        if options.wait > 0 && Rout.Ticks() >= deadline
          throw TimeoutError("It took too long")
        Sleep 1
      }
      isDone := true
      DllCall("GetExitCodeProcess", "Ptr", handle, "UInt*", &code := 0)
    } finally {
      if handle && !isDone {
        if job
          DllCall("TerminateJobObject", "Ptr", job, "UInt", 1)
        else
          DllCall("TerminateProcess", "Ptr", handle, "UInt", 1)
      }
      handles.Push(handle, job, reading)
      for other in handles
        if other
          DllCall("CloseHandle", "Ptr", other)
    }

    ; Two more for the end of a text.
    output := Buffer(size + 2, 0)
    at := 0
    for part in parts {
      DllCall("RtlMoveMemory", "Ptr", output.Ptr + at, "Ptr", part.data, "UPtr", part.size)
      at += part.size
    }
    return { code: code, output: output }
  }
}
