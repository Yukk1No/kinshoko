# Is the menu to blame when the screenshot is slow to appear? The same cold start, asked from the menu and from F1 in turn.
param([string]$Out = 'launch', [int]$Rounds = 8)
. "$PSScriptRoot/desk.ps1"
New-Item $Out -ItemType Directory -Force | Out-Null
$Out = (Resolve-Path $Out).Path
function Say($t) { $t | Out-File "$Out/log.txt" -Append -Encoding utf8; $t | Out-String | Write-Host }
Get-Process kinshoko -ErrorAction SilentlyContinue | Stop-Process -Force
$exe = (Resolve-Path 'target/debug/kinshoko.exe').Path
function Find-Icon {
  $w = [Desk]::FindWindow('tray_icon_app', [NullString]::Value)
  if ($w -eq [IntPtr]::Zero) { return }
  foreach ($id in 0..6) {
    $i = New-Object Desk+IconId
    $i.Size = [Runtime.InteropServices.Marshal]::SizeOf($i); $i.Window = $w; $i.Id = $id
    $r = New-Object Desk+Rect
    if ([Desk]::Shell_NotifyIconGetRect([ref]$i, [ref]$r) -eq 0 -and $r.R -gt $r.L) { return $r }
  }
}
function Wait-For([int]$ms, [scriptblock]$what) {
  $c = [Diagnostics.Stopwatch]::StartNew()
  while ($c.ElapsedMilliseconds -lt $ms) { if (& $what) { return $c.ElapsedMilliseconds }; Start-Sleep -Milliseconds 30 }
  -1
}
foreach ($n in 1..$Rounds) {
  $by = if ($n % 2) { 'menu' } else { 'F1' }
  $env:KINSHOKO_DATA_DIR = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid())
  $env:KINSHOKO_CAPTURE_TIMING_LOG = "$Out/timing-$n.txt"
  $app = Start-Process $exe -ArgumentList '--autostart' -PassThru -RedirectStandardOutput "$Out/out-$n.txt" -RedirectStandardError "$Out/err-$n.txt"
  [void](Wait-For 20000 { Find-Icon }); Start-Sleep 2
  [Desk]::HideConsoles()
  if ($by -eq 'menu') {
    $t = Find-Icon; [void][Desk]::SetCursorPos([int](($t.L + $t.R) / 2), [int](($t.T + $t.B) / 2)); Start-Sleep -Milliseconds 200
    [Desk]::Click($true); $r = Wait-Panel; Start-Sleep -Milliseconds 400
    [void][Desk]::SetCursorPos($r.L + 100, $r.B - 106); Start-Sleep -Milliseconds 200; [Desk]::Click($false)
  } else { [Desk]::Key(0x70) }
  $shown = Wait-For 45000 { [Desk]::Titles($app.Id) -match ' 1920x10' }
  Say "$n $by`: overlay after $shown ms, responding $((Get-Process -Id $app.Id).Responding), $([Desk]::Titles($app.Id))"
  if ($shown -lt 0) { [Desk]::Shot("$Out/stuck-$n.png", 0, 0, 1920, 1080) }
  if (Test-Path "$Out/timing-$n.txt") { Say (Get-Content "$Out/timing-$n.txt") }
  Get-ChildItem "$env:KINSHOKO_DATA_DIR" -Recurse -Filter *.log -ErrorAction SilentlyContinue | ForEach-Object { Say (Get-Content $_.FullName -Tail 12 -Encoding utf8) }
  [Desk]::Key(0x1B); Start-Sleep -Milliseconds 500
  $app.Kill(); [void]$app.WaitForExit(5000); Start-Sleep 1
}
