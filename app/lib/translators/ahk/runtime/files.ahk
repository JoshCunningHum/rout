; Files and folders, always by one exact path.
class RoutFile {
  ; AHK takes `*` and `?` for patterns, which could mean many files. A path that isn't whole would start in the
  ; folder of the script.
  static Exact(path) {
    path := Trim(path, ' `t`r`n"')
    if path = ""
      throw ValueError("The path is empty")
    if path ~= '[*?<>|"\x00-\x1f]'
      throw ValueError("This isn't the path of one file or folder: " path)
    path := StrReplace(path, "/", "\")
    if !(path ~= "i)^([a-z]:\\|\\\\[^\\.])")
      throw ValueError("Use a whole path, such as C:\Files\a.txt, and not " path)
    ; Without `..`, so it's the one that Windows takes.
    size := DllCall("GetFullPathNameW", "Str", path, "UInt", 0, "Ptr", 0, "Ptr", 0, "UInt")
    full := Buffer(size * 2, 0)
    if !DllCall("GetFullPathNameW", "Str", path, "UInt", size, "Ptr", full, "Ptr", 0, "UInt")
      throw OSError()
    full := StrGet(full)
    return RoutFile.IsDrive(full) ? full : RTrim(full, "\")
  }

  ; `C:\`, or a whole share on the network.
  static IsDrive(path) => path ~= "i)^([a-z]:\\*|\\\\[^\\]+(\\+[^\\]*)?\\*)$"

  static Existing(path) {
    path := RoutFile.Exact(path)
    if !FileExist(path)
      throw TargetError("There is no " path)
    return path
  }

  static Copy(from, to, isOverwriting) => RoutFile.Transfer(from, to, isOverwriting, false)
  static Move(from, to, isOverwriting) => RoutFile.Transfer(from, to, isOverwriting, true)

  ; A file that goes to a folder keeps its name.
  static Transfer(from, to, isOverwriting, isMoving) {
    from := RoutFile.Existing(from), to := RoutFile.Exact(to)
    isFolder := DirExist(from) != ""
    if isMoving && RoutFile.IsDrive(from)
      throw ValueError("This is a whole drive: " from)
    if !isFolder && DirExist(to) {
      SplitPath from, &name
      to := RTrim(to, "\") "\" name
    }
    if from = to
      throw ValueError("This is the same place: " to)
    if isFolder && InStr(to "\", RTrim(from, "\") "\") = 1
      throw ValueError("A folder can't go into itself")
    if !isOverwriting && FileExist(to)
      throw Error("There is something already: " to)
    if isFolder && isMoving
      DirMove from, to, isOverwriting ? 1 : 0
    else if isFolder
      DirCopy from, to, isOverwriting
    else if isMoving
      FileMove from, to, isOverwriting
    else
      FileCopy from, to, isOverwriting
  }

  static Delete(path, isPermanent) {
    path := RoutFile.Existing(path)
    if RoutFile.IsDrive(path)
      throw ValueError("This is a whole drive: " path)
    if !isPermanent {
      ; Windows would delete it for good from a drive without one.
      if !(path ~= "i)^[a-z]:") || DriveGetType(SubStr(path, 1, 3)) != "Fixed"
        throw Error("There is no Recycle Bin for " path)
      FileRecycle path
      return
    }
    ; Of a link to a folder, only the link.
    if DirExist(path)
      DirDelete path, !InStr(FileGetAttrib(path), "L")
    else
      FileDelete path
  }

  static CreateFolder(path) {
    DirCreate RoutFile.Exact(path)
  }

  ; UTF-8, unless it says something else at its start or can't be that.
  static Read(path) {
    path := RoutFile.Existing(path)
    if DirExist(path)
      throw ValueError("This is a folder: " path)
    data := FileRead(path, "RAW")
    size := data.Size
    if size >= 2 && NumGet(data, 0, "UShort") = 0xFEFF
      return StrGet(data.Ptr + 2, (size - 2) // 2, "UTF-16")
    start := size >= 3 && NumGet(data, 0, "UShort") = 0xBBEF && NumGet(data, 2, "UChar") = 0xBF ? 3 : 0
    if size = start
      return ""
    ; MB_ERR_INVALID_CHARS
    isUtf8 := DllCall("MultiByteToWideChar", "UInt", 65001, "UInt", 8, "Ptr", data.Ptr + start, "Int", size - start, "Ptr", 0, "Int", 0)
    return StrGet(data.Ptr + start, size - start, isUtf8 ? "UTF-8" : "CP0")
  }

  static Write(path, text, isAppending) {
    path := RoutFile.Exact(path)
    if DirExist(path)
      throw ValueError("This is a folder: " path)
    file := FileOpen(path, isAppending ? "a" : "w", "UTF-8-RAW")
    file.Write(text)
    file.Close()
  }
}
