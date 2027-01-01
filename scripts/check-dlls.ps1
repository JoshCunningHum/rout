# Checks that the built rout.exe and routd.exe only need DLLs that a clean Windows has, and that the installer asks for the right
# Visual C++ Runtime. Part of `just release-build`.
$ErrorActionPreference = 'Stop'
# The bar makes downloads slow.
$ProgressPreference = 'SilentlyContinue'
Set-Location (Split-Path $PSScriptRoot)

$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -latest -products * -property installationPath
$dumpbin = (Get-ChildItem "$vs\VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe" | Select-Object -Last 1).FullName
if (-not $dumpbin) { throw 'dumpbin.exe of Visual Studio is missing' }

$missing = foreach ($name in 'rout.exe', 'routd.exe') {
  $dlls = & $dumpbin /nologo /dependents "src-tauri\target\release\$name" | Select-String '^\s+(\S+\.dll)$' | ForEach-Object { $_.Matches[0].Groups[1].Value }
  if (-not $dlls) { throw "dumpbin didn't list what $name needs" }
  Write-Host "${name}: $($dlls -join ', ')"
  # This computer has the Visual C++ Runtime, and others may not. The installer asks for it, but only routd may need it.
  $runtime = @($dlls | Where-Object { $_ -match '^(vcruntime|msvcp|concrt|vcomp)' })
  $system = @($dlls | Where-Object { $_ -notin $runtime -and -not ($_ -like 'api-ms-win-*' -or (Test-Path "$env:SystemRoot\System32\$_")) })
  if ($name -ne 'routd.exe') { $system += $runtime }
  $system | Where-Object { $_ } | ForEach-Object { "$name needs $_" }
}
if ($missing) { throw ($missing -join '; ') }

$hook = Get-Content src-tauri\windows\installer.nsh -Raw
$wanted = [int][regex]::Match($hook, 'VC_RUNTIME_MINOR (\d+)').Groups[1].Value
$url = [regex]::Match($hook, 'VC_RUNTIME_URL "([^"]+)"').Groups[1].Value
$linker = & $dumpbin /nologo /headers src-tauri\target\release\routd.exe | Select-String '14\.(\d+) linker version' | Select-Object -First 1
$built = [int]$linker.Matches[0].Groups[1].Value
$download = Join-Path $env:TEMP 'rout-vc-redist.exe'
Invoke-WebRequest $url -OutFile $download -UseBasicParsing
$file = Get-Item $download
$signature = Get-AuthenticodeSignature $download
Write-Host "routd is built with 14.$built, the installer asks for 14.$wanted, and Microsoft has $($file.VersionInfo.FileVersion)"
if ($built -gt $wanted) { throw "Set VC_RUNTIME_MINOR in installer.nsh to $built" }
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike '*O=Microsoft Corporation*') { throw "$url isn't a file from Microsoft" }
if ($file.VersionInfo.FileMajorPart -ne 14 -or $file.VersionInfo.FileMinorPart -lt $wanted) { throw "$url is too old" }
