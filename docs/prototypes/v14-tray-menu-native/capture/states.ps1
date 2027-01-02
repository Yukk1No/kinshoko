# Quick look: the crate's own example, without the app.
param([string]$Out = 'quick')
. "$PSScriptRoot/desk.ps1"
New-Item $Out -ItemType Directory -Force | Out-Null
Get-Process ServerManager -ErrorAction SilentlyContinue | Stop-Process -Force
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { "resolution: $_" }
Start-Sleep 2
$exe = Resolve-Path 'target/debug/examples/states.exe'
$log = "$Out/log.txt"
function Say($t) { $t | Out-File $log -Append -Encoding utf8; $t | Out-String | Write-Host }
$screen = [Windows.Forms.Screen]::PrimaryScreen
Say "screen $($screen.Bounds) work $($screen.WorkingArea) dpi $([Desk]::GetDpiForSystem())"
Say "taskbar $([Desk]::FindWindow('Shell_TrayWnd', [NullString]::Value)) explorer $((Get-Process explorer -ErrorAction SilentlyContinue).Id)"

function Take($name, $words, $row, [scriptblock]$then) {
  $s = [Windows.Forms.Screen]::PrimaryScreen
  $b = $s.Bounds; $wa = $s.WorkingArea
  $x = $b.Right - [int](320 * ($wa.Height -ge 0)); $y = $wa.Bottom + 12
  [void][Desk]::SetCursorPos($x + 12, $y + 12)
  $info = New-Object Diagnostics.ProcessStartInfo $exe, "$words hold=12 x=$x y=$y"
  $info.UseShellExecute = $false; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
  $p = [Diagnostics.Process]::Start($info)
  try { $r = Wait-Panel } catch { Say "$name did not open"; if (-not $p.HasExited) { $p.Kill() }; Say ($p.StandardOutput.ReadToEnd() + $p.StandardError.ReadToEnd()); return }
  Start-Sleep -Milliseconds 500
  if ($null -ne $row) {
    [void][Desk]::SetCursorPos([int](($r.L + $r.R) / 2) - 30, [int]($r.T + ($r.B - $r.T) * $row))
    Start-Sleep -Milliseconds 700
  }
  if ($then) { & $then }
  $m = 48
  [Desk]::Shot("$pwd/$Out/$name.png", $r.L - $m, $r.T - $m, $r.R - $r.L + 2 * $m, [Math]::Min($r.B - $r.T + 2 * $m + 20, $b.Bottom - $r.T + $m))
  if ($name -eq 'normal') { [Desk]::Shot("$pwd/$Out/$name-screen.png", 0, 0, $b.Width, $b.Height) }
  Say "$name panel $($r.L),$($r.T) $($r.R - $r.L)x$($r.B - $r.T) foreground $([Desk]::GetForegroundWindow() -eq [Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value))"
  [Desk]::Key(0x1B)
  if ($words -like '*twice*') { Start-Sleep -Milliseconds 700; [Desk]::Key(0x1B) }
  if (-not $p.WaitForExit(2000)) { Say "Esc did not close $name"; $p.Kill() }
  Say ($p.StandardOutput.ReadToEnd() + $p.StandardError.ReadToEnd())
}
$env:TRAY_TRACE = '1'
Set-Night $false
Take normal 'zh'
Take hover-toggle 'zh' 0.88
Take hover-open 'zh' 0.17
Take twice 'zh twice'
Take hover 'zh' 0.62 { Say (Get-Spoken) }
Take news 'zh news' 0.12
Take empty 'zh empty text'
Take keys 'zh' $null { [Desk]::Key(0x28); Start-Sleep -Milliseconds 200; Say (Get-Spoken) }
Take english 'en news hidden' 0.9
Set-Night $true
Take night 'zh news' 0.5
foreach ($step in 2, 3) { Say "scale step $step $([Desk]::Scale($step))"; Start-Sleep 2; Say "dpi $([Windows.Forms.Screen]::PrimaryScreen.WorkingArea)"; Take "night-step$step" 'zh' 0.6 }
[void][Desk]::Scale(0)
Say "ffmpeg: $((Get-Command ffmpeg -ErrorAction SilentlyContinue).Source)"
Say "modes: $([Desk]::Modes())"
foreach ($size in @(3840, 2160), @(2560, 1600), @(2560, 1440)) {
  try { Set-DisplayResolution -Width $size[0] -Height $size[1] -Force | Out-Null } catch { Say "$size $_"; continue }
  Start-Sleep 2
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  Say "asked $size got $($b.Width)x$($b.Height)"
  if ($b.Width -ge 2048) { foreach ($step in 1..6) { Say "step $step $([Desk]::Scale($step))" }; Start-Sleep 2; Take "large" 'zh' 0.6; break }
}
