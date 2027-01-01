# Checks that an installed routd runs spaces with the real AutoHotkey: `check-running.ps1 <folder of routd.exe>`.
# Part of `just check-windows`. It ends every script and routd of whoever runs it.
param([Parameter(Mandatory)][string] $Folder)
$ErrorActionPreference = 'Stop'

$routd = Join-Path $Folder 'routd.exe'
$live = 'src-tauri\target\selftest\live'
$space = '00000000-0000-4000-8000-000000000001'
$scripts = Join-Path $env:APPDATA "com.joshcunninghum.rout\scripts\$space"

function Add-Version($version, $code) {
  New-Item -ItemType Directory -Force "$scripts\$version" | Out-Null
  [IO.File]::WriteAllText("$scripts\$version\space.ahk", $code)
}
function Get-Status { & $routd status | ConvertFrom-Json }
function Get-Ahk { @(Get-Process AutoHotkey64 -ErrorAction Ignore) }
function Wait-For($what, [scriptblock] $test) {
  $until = (Get-Date).AddSeconds(10)
  while (-not (& $test)) {
    if ((Get-Date) -gt $until) { throw "$what didn't happen: $(& $routd status)" }
    Start-Sleep -Milliseconds 50
  }
  Write-Host "OK  $what"
}
function Invoke-Routd {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $answer = & $routd @args
  Write-Host "    routd $($args[0]) took $($watch.ElapsedMilliseconds) ms $answer"
  if ($LASTEXITCODE -ne 0) { throw "routd $args ended with $LASTEXITCODE" }
}

$code = Get-Content "$live\space.ahk" -Raw -Encoding UTF8
# Each one right before it runs, like the app does, since routd deletes the ones that don't run.
Add-Version 1 $code
Invoke-Routd run $space 1
Wait-For 'The space runs' { (Get-Status).spaces[0].state -eq 'running' }
$first = (Get-Ahk).Id
if (@($first).Count -ne 1) { throw "There are $(@($first).Count) AutoHotkey processes" }
# The space holds F20 down as soon as it starts, and one of its flows fails.
Wait-For 'A mistake is passed on' { (Get-Status).spaces[0].mistakes -eq 1 }
Write-Host "    $((Get-Status).spaces[0].error)"

Add-Version 3 "$code`nstatic oops {`n"
$answer = & $routd run $space 3
Write-Host "    $answer"
if ($LASTEXITCODE -ne 2) { throw 'A script that doesn''t load was started' }
if ("$answer" -notmatch '\(line \d+\)') { throw 'It doesn''t say where the mistake is' }
if ((Get-Ahk).Id -ne $first) { throw 'The running script was stopped for one that doesn''t load' }

Add-Version 2 "$code`n; Another version`n"
$watch = [Diagnostics.Stopwatch]::StartNew()
Invoke-Routd run $space 2
if ($watch.ElapsedMilliseconds -gt 1400) { throw 'The old script had to be ended by force' }
Wait-For 'It was replaced' { (Get-Status).spaces[0].version -eq '2' -and (Get-Ahk).Count -eq 1 -and (Get-Ahk).Id -ne $first }

$log = Join-Path $env:TEMP 'rout-log.txt'
$reader = Start-Process $routd "log $space" -RedirectStandardOutput $log -NoNewWindow -PassThru
function Get-Log { Get-Content $log | Where-Object { $_ } | ForEach-Object { ($_ | ConvertFrom-Json).lines } }
Wait-For 'The log says what a flow did' { @(Get-Log | Where-Object { $_.kind -eq 'message' -and $_.text -eq "Hello`n0" -and $_.node -eq 'hello' }).Count -ge 2 }
Get-Log | ForEach-Object { Write-Host "    $($_.number) $($_.kind) $($_.level) $($_.flow) $($_.node) $($_.text -replace "`n", ' / ')" }
if (-not (Get-Log | Where-Object { $_.kind -eq 'end' -and $_.level -eq 'error' -and $_.node -eq 'fail' })) { throw 'The log has no error of the flow' }
$call = Get-Log | Where-Object { $_.kind -eq 'call' -and $_.node -eq 'call' } | Select-Object -First 1
$inside = Get-Log | Where-Object { $_.node -eq 'inside' } | Select-Object -First 1
if (-not $call -or $call.depth -ne 0 -or $inside.depth -ne 1) { throw "The log doesn't say what ran inside of a call: $($call.depth) $($inside.depth)" }

# Everything about a line, with `name=value` on each line of the answer.
function Get-More([string]$node) {
  $line = Get-Log | Where-Object { $_.node -eq $node } | Select-Object -Last 1
  $more = @{}
  foreach ($part in & $routd more $space $line.number) {
    $name, $value = $part -split '=', 2
    $more[$name] = $value
  }
  if (-not $more.details) { throw "The log has no details of $node" }
  Write-Host "    $node took $($line.ms) ms $($more.details) $($more.picture)"
  $more.details = $more.details.Replace('\\', '\') | ConvertFrom-Json
  $more
}
foreach ($node in 'move', 'read') {
  $more = Get-More $node
  if (-not $more.details.told -or -not $more.details.window) { throw "The details of $node aren't complete" }
  if (-not $more.picture -or -not $more.data) { throw "The log has no picture of $node" }
  $bytes = [Convert]::FromBase64String($more.data)
  if ($bytes[0] -ne 0xFF -or $bytes[1] -ne 0xD8) { throw "The picture of $node isn't a JPEG" }
}
$failed = (Get-More 'fail').details.told | Where-Object { $_.kind -eq 'before' }
if ($failed.name -ne '$n' -or $failed.value -ne 0) { throw 'The log doesn''t say what the variable was' }
Write-Host 'OK  The log has details and pictures'
foreach ($keep in @(), @('--keep', "${space}:9999")) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  # Not found is fine too.
  1..10 | ForEach-Object { $null = & $routd read-text --region screen:main,0,0,600,200 @keep }
  Write-Host "    Reading text takes $($watch.ElapsedMilliseconds / 10) ms $(if ($keep) { 'with' } else { 'without' }) a picture for the log"
}
$reader | Stop-Process

# A search by starting routd.exe each time, and through its pipe like a script does.
$find = 'find-image', '--image', (Resolve-Path 'src-tauri\crates\routd\tests\button.png').Path, '--region', 'screen:main,0,0,600,200'
function Invoke-Pipe([string[]] $arguments) {
  $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', "routd-$env:USERNAME", 'InOut')
  try {
    $pipe.Connect(2000)
    $request = [Text.Encoding]::UTF8.GetBytes((@{ arguments = $arguments; plain = $true } | ConvertTo-Json -Compress) + "`n")
    $pipe.Write($request, 0, $request.Length)
    [IO.StreamReader]::new($pipe).ReadToEnd()
  } finally {
    $pipe.Dispose()
  }
}
$answer = Invoke-Pipe $find
if ($answer -notmatch '^code=[01]\nfound=[01]\n') { throw "The pipe answered: $answer" }
# It has to look until the time is up, and not only once.
$text = 'read-text', '--text', 'nobody has this on the screen', '--region', 'screen:main,0,0,600,200'
foreach ($search in $find, $text) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $answer = Invoke-Pipe ($search + '--wait', '1000')
  if ($answer -notmatch '^code=1\n') { throw "This shouldn't be found: $answer" }
  if ($watch.ElapsedMilliseconds -lt 950) { throw "$($search[0]) only waited $($watch.ElapsedMilliseconds) of 1000 ms" }
}
Write-Host 'OK  A search waits until the time is up'
# Any color is there, and the answers go on until the pipe closes.
$color = 'find-pixel', '--color', '#808080', '--tolerance', '100', '--region', 'screen:main,0,0,600,200'
foreach ($way in 'standard', 'duplication') {
  $answer = Invoke-Pipe ($color + '--capture', $way)
  if ($answer -notmatch '^code=0\n' -or $answer -notmatch '(?m)^capturems=(.+)$') { throw "No picture by $way`: $answer" }
  $took = $Matches[1]
  $instead = if ($answer -match '(?m)^instead=(.+)$') { ", by the standard way: $($Matches[1])" }
  Write-Host "    A picture by $way takes $took ms$instead"
}
$null = & $routd @find
$started = (Measure-Command { 1..20 | ForEach-Object { $null = & $routd @find } }).TotalMilliseconds / 20
$asked = (Measure-Command { 1..20 | ForEach-Object { $null = Invoke-Pipe $find } }).TotalMilliseconds / 20
Write-Host ('OK  A search takes {0:n1} ms through the pipe, and {1:n1} ms by starting routd.exe' -f $asked, $started)

$watch = [Diagnostics.Stopwatch]::StartNew()
$answer = "$(& $routd values $space)"
Write-Host "    routd values took $($watch.ElapsedMilliseconds) ms $answer"
# routd writes a backslash as two.
$values = ($answer -replace '^values=', '').Replace('\\', '\') | ConvertFrom-Json
$isRight = $values.n -eq 0 -and $values.text -ceq "a `"b`" \`n`tc" -and $values.on -eq $true -and "$($values.spot.numbers)" -eq '1 2' -and
  $values.spot.type -eq 'position' -and $values.items.Count -eq 3 -and $values.items[1] -eq 'two' -and $values.items[2] -eq $false -and
  $values.stats.entries.Count -eq 2 -and $values.stats.entries[0][0] -eq 'a' -and $values.stats.entries[1][0] -eq 1 -and $values.stats.entries[1][1] -eq $true
if (-not $isRight) { throw 'The values of the variables are wrong' }
Write-Host 'OK  It says the values of its variables'

Invoke-Routd panic
Wait-For 'The panic key stops it' { (Get-Status).suspended -and (Get-Ahk).Count -eq 0 }
Invoke-Routd resume
Wait-For 'It goes on' { (Get-Status).spaces[0].state -eq 'running' }

Get-Ahk | Stop-Process -Force
Wait-For 'A crash is noticed' { (Get-Status).spaces[0].state -eq 'failed' }
[IO.File]::WriteAllText("$scripts\slow", '700')
Invoke-Routd run $space 2
$log = Join-Path $env:TEMP 'rout-slow-log.txt'
$reader = Start-Process $routd "log $space" -RedirectStandardOutput $log -NoNewWindow -PassThru
function Get-Gaps {
  $lines = @(Get-Log)
  foreach ($end in $lines | Where-Object { $_.kind -eq 'end' -and $_.node -eq 'fail' }) {
    $before = $lines | Where-Object { $_.node -eq 'hello' -and $_.number -lt $end.number } | Select-Object -Last 1
    $end.at - $before.at
  }
}
Wait-For 'Slow mode waits after a node' { @(Get-Gaps)[-1] -ge 650 }
if (@(Get-Gaps)[0] -ge 650) { throw 'It waits without slow mode too' }
$reader | Stop-Process
Remove-Item "$scripts\slow"
Invoke-Routd stop $space
Wait-For 'It stops' { (Get-Status).spaces.Count -eq 0 -and (Get-Ahk).Count -eq 0 }

Invoke-Routd run $space 2
Get-Process routd | Stop-Process -Force
Wait-For 'Nothing is left without routd' { (Get-Ahk).Count -eq 0 }

Invoke-Routd run $space 2
Invoke-Routd quit
Wait-For 'Nothing is left after quitting' { (Get-Ahk).Count -eq 0 -and -not (Get-Process routd -ErrorAction Ignore) }
Remove-Item -Recurse $scripts
