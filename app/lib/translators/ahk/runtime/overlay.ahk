; Says that a flow of a space is running. Only for a space with an `overlay`, which is how far across and down it is on the
; main screen: `[1, 0]` is the top right.
class RoutOverlay {
  static margin := 16

  ; Made when the script starts, since showing it has to be quick.
  static Prepare(space) {
    if !space.HasOwnProp("overlay")
      return
    try {
      ; Clicks go through a window with WS_EX_TRANSPARENT and WS_EX_LAYERED, and WS_EX_NOACTIVATE never gets the focus.
      notice := Gui("+AlwaysOnTop -Caption +ToolWindow -DPIScale +E0x20 +E0x80000 +E0x8000000", "")
      notice.BackColor := "18181B"
      notice.MarginX := 14
      notice.MarginY := 8
      notice.SetFont("s10 cFAFAFA", "Segoe UI")
      title := StrLen(space.title) > 40 ? SubStr(space.title, 1, 40) "..." : space.title
      ; SS_NOPREFIX, since an & would underline what comes after it.
      notice.AddText("+0x80", title ": flow running")
      ; LWA_ALPHA. A layered window only shows after this.
      DllCall("SetLayeredWindowAttributes", "Ptr", notice.Hwnd, "UInt", 0, "UChar", 225, "UInt", 2)
      ; WDA_EXCLUDEFROMCAPTURE: searches and pictures see what is behind it. Windows before 10 2004 doesn't know it.
      DllCall("SetWindowDisplayAffinity", "Ptr", notice.Hwnd, "UInt", 0x11)
      notice.Show("Hide AutoSize")
      space.notice := notice
    } catch Any as problem {
      Rout.Report(space.title ": overlay", problem)
    }
  }

  ; A flow never stops because of it.
  static Show(space) {
    if !space.HasOwnProp("notice")
      return
    try {
      MonitorGetWorkArea(MonitorGetPrimary(), &left, &top, &right, &bottom)
      space.notice.GetPos(, , &width, &height)
      x := left + RoutOverlay.margin + (right - left - width - 2 * RoutOverlay.margin) * space.overlay[1]
      y := top + RoutOverlay.margin + (bottom - top - height - 2 * RoutOverlay.margin) * space.overlay[2]
      space.notice.Show("NA x" Round(x) " y" Round(y))
    }
  }

  static Hide(space) {
    if space.HasOwnProp("notice")
      try space.notice.Hide()
  }
}
