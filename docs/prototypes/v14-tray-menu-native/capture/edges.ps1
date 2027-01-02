# The taskbar on each side of the screen (Windows Server 2022 still allows all four), with the crate's example.
param([string]$Out = 'edges')
. "$PSScriptRoot/desk.ps1"
New-Item $Out -ItemType Directory -Force | Out-Null
$Out = (Resolve-Path $Out).Path
$log = "$Out/log.txt"
function Say($t) { $t | Out-File $log -Append -Encoding utf8; $t | Out-String | Write-Host }
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Child { [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t); }
'@
Get-Process ServerManager -ErrorAction SilentlyContinue | Stop-Process -Force
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force | Out-Null } catch { Say "resolution: $_" }
[Desk]::Wallpaper((Resolve-Path "$PSScriptRoot/art/desk.jpg").Path)
Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' HideIcons 1 -Type DWord
$exe = (Resolve-Path 'target/debug/examples/states.exe').Path
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3'
foreach ($edge in @(@('left', 0), @('top', 1), @('right', 2), @('bottom', 3))) {
  $bytes = (Get-ItemProperty $key).Settings
  $bytes[12] = $edge[1]
  Set-ItemProperty $key Settings $bytes -Type Binary
  Stop-Process -Name explorer -Force
  Start-Sleep 5
  if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer; Start-Sleep 4 }
  $bar = [Desk]::FindWindow('Shell_TrayWnd', [NullString]::Value)
  $tray = [Child]::FindWindowEx($bar, [IntPtr]::Zero, 'TrayNotifyWnd', [NullString]::Value)
  $r = New-Object Desk+Rect; [void][Desk]::GetWindowRect($tray, [ref]$r)
  $b = New-Object Desk+Rect; [void][Desk]::GetWindowRect($bar, [ref]$b)
  Say "$($edge[0]): taskbar $($b.L),$($b.T),$($b.R),$($b.B) tray $($r.L),$($r.T),$($r.R),$($r.B)"
  # Where the first icon of the notification area sits
  if ($b.R - $b.L -gt $b.B - $b.T) { $x = $r.L + 4; $y = [int](($r.T + $r.B) / 2) - 12 } else { $x = [int](($r.L + $r.R) / 2) - 12; $y = $r.T + 4 }
  [void][Desk]::SetCursorPos($x + 12, $y + 12)
  $info = New-Object Diagnostics.ProcessStartInfo $exe, "zh news hold=10 x=$x y=$y"
  $info.UseShellExecute = $false; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
  $p = [Diagnostics.Process]::Start($info)
  try {
    $m = Wait-Panel; Start-Sleep -Milliseconds 600
    Say "  panel $($m.L),$($m.T),$($m.R),$($m.B)"
    [Desk]::Shot("$Out/edge-$($edge[0]).png", 0, 0, 1920, 1080)
    [Desk]::Key(0x1B)
  } catch { Say "  $_" }
  if (-not $p.WaitForExit(3000)) { $p.Kill() }
}
