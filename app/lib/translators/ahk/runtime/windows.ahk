; Brings windows to the front.
class RoutWindow {
  ; The first way to find it that fits any window counts. Of several windows, that is the one used last.
  static Focus(flow, windows, wait) {
    id := flow.LookFor(wait, 50, () => RoutWindow.Find(windows))
    if !id
      throw TargetError("The window wasn't found")
    RoutWindow.Activate(id)
  }

  static Find(windows) {
    for window in windows {
      ; From the front to the back.
      for id in WinGetList() {
        if RoutScreen.Fits(window, id)
          return id
      }
    }
    return ""
  }

  static Activate(id) {
    WinActivate id
    if !WinWaitActive(id, , 1)
      throw Error("Windows didn't bring the window to the front")
  }

  ; The mouse goes to the center, and the window in front there gets the keys.
  static FocusScreen(flow, name) {
    screen := RoutScreen.Named(name)
    flow.MoveTo(RoutPosition((screen.right - screen.left) // 2, (screen.bottom - screen.top) // 2, name))
    for id in WinGetList() {
      if RoutWindow.IsOn(screen, id)
        return RoutWindow.Activate(id)
    }
  }

  ; Most of the window has to be there. Leaves out the desktop, the taskbar, and what can't be active.
  static IsOn(screen, id) {
    static parts := Map("Progman", 1, "WorkerW", 1, "Shell_TrayWnd", 1, "Shell_SecondaryTrayWnd", 1)
    try {
      ; WS_EX_TOOLWINDOW and WS_EX_NOACTIVATE.
      if WinGetTitle(id) = "" || parts.Has(WinGetClass(id)) || WinGetExStyle(id) & 0x08000080 || WinGetMinMax(id) = -1
        return false
      WinGetPos &x, &y, &width, &height, id
      x += width // 2, y += height // 2
      return x >= screen.left && x < screen.right && y >= screen.top && y < screen.bottom
    }
    ; It was closed in the meantime.
    return false
  }
}
