; Programs, web addresses and commands.
class RoutProgram {
  ; Each argument stays one, whatever is in it.
  static Open(flow, path, args, folder, isWaiting) {
    path := Trim(path, ' `t"')
    if path = ""
      throw ValueError("There is no program to open")
    line := '"' path '"'
    isBatch := path ~= "i)\.(bat|cmd)$"
    for arg in args {
      ; Windows runs these with cmd, which has other rules for quotes and would run what comes after one.
      if isBatch && arg ~= '["%\r\n]'
        throw ValueError("A batch file can't get an argument with quotes, % or line breaks")
      line .= " " RoutTool.Quoted(arg)
    }
    if folder = "" {
      SplitPath path, , &folder
      if !DirExist(folder)
        folder := EnvGet("USERPROFILE")
    }
    Run line, folder, , &id
    if !isWaiting
      return
    if !id
      throw Error("Windows doesn't say when this closes")
    while ProcessExist(id)
      flow.Wait(20)
  }

  ; Anything else than a web address could open a file or start a program.
  static OpenUrl(url) {
    url := Trim(url)
    if !(url ~= "i)^https?://[^\s/]") || url ~= "[\x00-\x1f]"
      throw ValueError("This isn't a web address")
    url := StrReplace(StrReplace(url, " ", "%20"), '"', "%22")
    if DllCall("shell32\ShellExecuteW", "Ptr", 0, "Str", "open", "Str", url, "Ptr", 0, "Ptr", 0, "Int", 1, "Ptr") <= 32
      throw Error("Windows couldn't open this address")
  }

  static Close(compare, name, isAll) {
    if name = ""
      throw ValueError("There is no program to close")
    count := 0
    for process in RoutProgram.All() {
      if process.id = DllCall("GetCurrentProcessId", "UInt") || !RoutScreen.Matches(process.name, compare, name, false)
        continue
      if !ProcessClose(process.id)
        throw Error(process.name " couldn't be closed")
      count += 1
      if !isAll
        return
    }
    if !count
      throw TargetError("No program with this name is running: " name)
  }

  static All() {
    is64 := A_PtrSize = 8
    ; TH32CS_SNAPPROCESS
    list := DllCall("CreateToolhelp32Snapshot", "UInt", 2, "UInt", 0, "Ptr")
    if list = -1
      throw OSError()
    result := []
    entry := Buffer(is64 ? 568 : 556, 0)
    NumPut("UInt", entry.Size, entry)
    hasMore := DllCall("Process32FirstW", "Ptr", list, "Ptr", entry)
    while hasMore {
      result.Push({ id: NumGet(entry, 8, "UInt"), name: StrGet(entry.Ptr + (is64 ? 44 : 36), 260) })
      hasMore := DllCall("Process32NextW", "Ptr", list, "Ptr", entry)
    }
    DllCall("CloseHandle", "Ptr", list)
    return result
  }

  ; Gives what the command wrote. With `wait` 0 it isn't waited for, and then nothing is known about it.
  static Command(flow, shell, command, isHidden, wait, hasOutput) {
    if Trim(command, " `t`r`n") = ""
      throw ValueError("There is no command")
    if shell = "cmd" {
      command := Trim(command, "`r`n")
      if InStr(command, "`n")
        throw ValueError("cmd only takes one line. Use PowerShell for more")
      file := A_ComSpec
      line := '"' file '" /d /s /c "' command '"'
      encoding := "CP" DllCall("GetOEMCP", "UInt")
    } else {
      file := A_WinDir "\System32\WindowsPowerShell\v1.0\powershell.exe"
      if hasOutput
        command := "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $ProgressPreference = 'SilentlyContinue'`n" command
      ; Encoded, so there are no quotes to get wrong.
      line := '"' file '" -NoLogo -NoProfile ' (isHidden ? "-NonInteractive " : "") "-OutputFormat Text -EncodedCommand " RoutProgram.Encoded(command)
      encoding := "UTF-8"
    }
    answer := RoutProcess.Run(flow, file, line, {
      folder: EnvGet("USERPROFILE"), isHidden: isHidden, wait: wait, hasOutput: hasOutput && wait != 0, isWhole: true
    })
    if !answer
      return ""
    if answer.code != 0
      throw Error("The command ended with code " answer.code)
    return hasOutput ? RTrim(StrGet(answer.output, encoding), "`r`n") : ""
  }

  ; Base64 of UTF-16, as PowerShell wants it.
  static Encoded(text) {
    size := StrLen(text) * 2
    ; CRYPT_STRING_BASE64 without line breaks.
    DllCall("crypt32\CryptBinaryToStringW", "Str", text, "UInt", size, "UInt", 0x40000001, "Ptr", 0, "UInt*", &length := 0)
    result := Buffer(length * 2, 0)
    if !DllCall("crypt32\CryptBinaryToStringW", "Str", text, "UInt", size, "UInt", 0x40000001, "Ptr", result, "UInt*", &length)
      throw OSError()
    return StrGet(result)
  }
}
