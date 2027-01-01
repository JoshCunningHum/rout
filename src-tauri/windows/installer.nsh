; Added to Tauri's installer. See docs/design/tools.md.

; routd is built with this version, 14.52, and needs at least the same one to run. scripts/check-dlls.ps1 checks both.
!define VC_RUNTIME_MINOR 52
!define VC_RUNTIME_URL "https://aka.ms/vc14/vc_redist.x64.exe"

; Windows can't replace or delete a program that is running. This stops the spaces too, so no key stays held down.
!macro QUIT_ROUTD
  ${If} ${FileExists} "$INSTDIR\routd.exe"
    DetailPrint "Stopping the spaces"
    nsExec::Exec '"$INSTDIR\routd.exe" quit'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  Push $0
  !insertmacro QUIT_ROUTD
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Push $0
  !insertmacro QUIT_ROUTD
  Pop $0
!macroend

; The runtime isn't in the installer, since the GPL only leaves out system libraries that don't come with a program.
!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  ReadRegDWORD $1 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Minor"
  ${If} $0 != 1
  ${OrIf} $1 < ${VC_RUNTIME_MINOR}
    DetailPrint "The Microsoft Visual C++ Runtime is missing or too old"
    MessageBox MB_YESNO|MB_ICONINFORMATION "Finding images and text needs a newer Microsoft Visual C++ Runtime than this computer has. Everything else works without it.$\r$\n$\r$\nDownload it from Microsoft now? Run the file once your browser has it." /SD IDNO IDNO +2
    ExecShell "open" "${VC_RUNTIME_URL}"
  ${EndIf}
  Pop $1
  Pop $0
!macroend
