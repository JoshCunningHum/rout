# `just check-windows`: the checks that take over the desktop. Installs the rout that was built last. See docs/design/releasing.md.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$setup = "src-tauri\target\release\bundle\nsis\rout_${version}_x64-setup.exe"
if (-not (Test-Path $setup)) { throw "$setup is missing. Run ``just release-build --try`` first" }
if (Get-Process rout -ErrorAction Ignore) { throw 'Close rout first' }

Write-Host "This installs rout $version, built $((Get-Item $setup).LastWriteTime), over the one you have."
Write-Host 'It also stops every running space, moves the mouse, types, and uses the clipboard. Leave the computer alone until it is done.'
if ((Read-Host 'Go on? [y/N]') -notmatch '^y(es)?$') { return }

$folder = "$env:LOCALAPPDATA\rout"
if (Test-Path "$folder\routd.exe") { & "$folder\routd.exe" quit }
# check-running.ps1 counts them, and ends them too.
if (Get-Process AutoHotkey64 -ErrorAction Ignore) { throw 'Close your other AutoHotkey scripts first' }

bunx vite-node --config vitest.config.ts scripts/build-selftest.ts
if ($LASTEXITCODE -ne 0) { throw 'The self-test was not built' }
$errors = Join-Path $env:TEMP 'rout-ahk-errors.txt'
$test = '"src-tauri\target\selftest\rout-selftest.ahk"'
# Loaded first, since an error in it would open a window.
foreach ($options in @('/ErrorStdOut=UTF-8', '/Validate', $test), @('/ErrorStdOut=UTF-8', $test, '--quiet')) {
  $ahk = Start-Process 'src-tauri\binaries\AutoHotkey64.exe' $options -PassThru -NoNewWindow -RedirectStandardError $errors
  # Windows PowerShell only knows the exit code when the handle was read before the end.
  $null = $ahk.Handle
  $isDone = $ahk.WaitForExit(120000)
  Get-Content $errors -Encoding UTF8
  if (-not $isDone) { $ahk.Kill(); throw 'AutoHotkey took too long' }
  if ('/Validate' -in $options -and $ahk.ExitCode -ne 0) { throw "The self-test doesn't load" }
}
Get-Content "$env:TEMP\rout-selftest.txt" -Encoding UTF8
if ($ahk.ExitCode -ne 0) { throw 'The self-test found mistakes' }

$install = Start-Process (Resolve-Path $setup).Path /S -PassThru
$null = $install.Handle
if (-not $install.WaitForExit(120000)) { $install.Kill(); throw 'The installer took too long' }
if ($install.ExitCode -ne 0) { throw "The installer ended with $($install.ExitCode)" }

$tests = 'src-tauri\crates\routd\tests'
& "$folder\routd.exe" find-image --image "$tests\button.png" --in "$tests\game.png"
if ($LASTEXITCODE -ne 0) { throw "routd didn't find the image: $LASTEXITCODE" }
& "$folder\routd.exe" read-text --in "$tests\game.png"
if ($LASTEXITCODE -ne 0) { throw "routd couldn't read text: $LASTEXITCODE" }
& "$folder\routd.exe" quit
& "$PSScriptRoot\check-running.ps1" $folder
Write-Host "`nEverything works. Open rout to start your spaces again."
