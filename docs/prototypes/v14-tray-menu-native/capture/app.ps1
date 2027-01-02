# The real app: right-click its real tray icon and photograph what opens. Debug build, throwaway data folder.
param([string]$Out = 'app')
. "$PSScriptRoot/desk.ps1"
New-Item $Out -ItemType Directory -Force | Out-Null
$Out = (Resolve-Path $Out).Path
$log = "$Out/log.txt"
function Say($t) { $t | Out-File $log -Append -Encoding utf8; $t | Out-String | Write-Host }
Get-Process ServerManager -ErrorAction SilentlyContinue | Stop-Process -Force
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force | Out-Null } catch { Say "resolution: $_" }
[Desk]::Wallpaper((Resolve-Path "$PSScriptRoot/art/desk.jpg").Path)
# A quiet desktop: no icons, no search box, no notices.
[Desk]::ToggleIcons()
[Desk]::CloseNotices()
Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' SearchboxTaskbarMode 0 -Type DWord -ErrorAction SilentlyContinue
$exe = (Resolve-Path 'target/debug/kinshoko.exe').Path
$script:app = $null

function Put-Image($name) {
  $i = [Drawing.Image]::FromFile((Resolve-Path "$PSScriptRoot/art/$name").Path)
  for ($n = 0; $n -lt 5; $n++) { try { [Windows.Forms.Clipboard]::SetImage($i); break } catch { Start-Sleep -Milliseconds 200 } }
  $i.Dispose()
}
function Start-App([string]$lang = 'zh-CN', [int]$news = 0) {
  $env:KINSHOKO_DATA_DIR = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid())
  $env:KINSHOKO_INTERFACE_LANG = $lang
  $env:KINSHOKO_TRAY_NEWS = "$news"
  $script:app = Start-Process $exe -ArgumentList '--autostart' -PassThru -RedirectStandardOutput "$Out/stdout-$lang-$news.txt" -RedirectStandardError "$Out/stderr-$lang-$news.txt"
  $script:tray = Wait-Icon
  [Desk]::HideConsoles(); [Desk]::CloseNotices()
  Say "icon $($tray.L),$($tray.T) $($tray.R - $tray.L)x$($tray.B - $tray.T)"
}
function Stop-App { if (-not $app.HasExited) { $app.Kill(); [void]$app.WaitForExit(5000) }; Start-Sleep -Milliseconds 500 }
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
# Windows hides a new icon in the overflow flyout; show it on the taskbar, as an artist would.
function Show-Icon {
  foreach ($k in Get-ChildItem 'HKCU:\Control Panel\NotifyIconSettings' -ErrorAction SilentlyContinue) {
    if ((Get-ItemProperty $k.PSPath).ExecutablePath -like '*kinshoko.exe') { Set-ItemProperty $k.PSPath IsPromoted 1 -Type DWord }
  }
}
function Wait-Icon {
  for ($i = 0; $i -lt 100; $i++) {
    Start-Sleep -Milliseconds 300
    if ($app.HasExited) { throw "the app exited $($app.ExitCode)" }
    if (-not (Find-Icon)) { continue }
    Show-Icon; Start-Sleep 2
    return Find-Icon
  }
  throw 'no tray icon'
}
function Open-Menu {
  $t = Find-Icon
  [Desk]::Glide([int](($t.L + $t.R) / 2), [int](($t.T + $t.B) / 2), 200)
  Start-Sleep -Milliseconds 150
  [Desk]::Click($true)
  $r = Wait-Panel
  Start-Sleep -Milliseconds 600
  $r
}
function Get-Rows {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [Windows.Automation.AutomationElement]::FromHandle([Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value))
  @($root.FindAll('Children', [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.BoundingRectangle })
}
# Rows count from the top of the reading order; negative counts from the end.
function Point-At([int]$row) {
  $rows = Get-Rows
  $b = if ($row -lt 0) { $rows[$rows.Count + $row] } else { $rows[$row] }
  [Desk]::Glide([int]($b.X + $b.Width * 0.45), [int]($b.Y + $b.Height * 0.55), 260)
  Start-Sleep -Milliseconds 550
}
function Shoot($name, $r) {
  $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  [Desk]::Shot("$Out/$name-desktop.png", 0, 0, $s.Width, $s.Height)
  $m = [int](44 * ($r.R - $r.L) / 264)
  $bottom = [Math]::Min($r.B + $m, $s.Bottom)
  $right = [Math]::Min($r.R + $m, $s.Right)
  [Desk]::Shot("$Out/$name.png", $r.L - $m, $r.T - $m, $right - $r.L + $m, $bottom - $r.T + $m)
  Say "$name panel $($r.L),$($r.T) $($r.R - $r.L)x$($r.B - $r.T) foreground $([Desk]::GetForegroundWindow() -eq [Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value))"
}
function Close-Menu {
  [Desk]::Key(0x1B)
  for ($i = 0; $i -lt 40; $i++) { if (-not (Get-Panel)) { return }; Start-Sleep -Milliseconds 25 }
  Say 'Esc did not close the menu'
}
function Mem($when) {
  $p = Get-Process -Id $app.Id
  $web = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*$($env:KINSHOKO_DATA_DIR)*" -or $_.ParentProcessId -eq $app.Id })
  Say ("memory {0}: private {1:n1} MB, working set {2:n1} MB, handles {3}, webview processes {4}" -f $when, ($p.PrivateMemorySize64 / 1MB), ($p.WorkingSet64 / 1MB), $p.HandleCount, $web.Count)
}

try {
  Set-Night $false
  [Windows.Forms.Clipboard]::SetText('not an image')
  Start-App
  Start-Sleep 3
  Mem 'before the first menu'
  # No pins, no image
  $r = Open-Menu; Say (Get-Spoken); Shoot 'empty' $r; Mem 'menu open'; Close-Menu
  Start-Sleep 1; Mem 'after the first menu'
  1..20 | ForEach-Object { [void](Open-Menu); Close-Menu }
  Start-Sleep 1; Mem 'after 20 more, still no pins'
  1..20 | ForEach-Object { [void](Open-Menu); Close-Menu }
  Start-Sleep 1; Mem 'after 40 more'
  # Keyboard: the same menu from the arrow keys
  $r = Open-Menu; 1..3 | ForEach-Object { [Desk]::Key(0x28); Start-Sleep -Milliseconds 60 }; Start-Sleep -Milliseconds 300; Shoot 'keyboard' $r; Close-Menu
  # Pin three pictures from the menu itself
  $spots = @(@('a08.jpg', -700, -60), @('a12.jpg', 520, -260), @('a26.jpg', 520, 140))
  foreach ($s in $spots) {
    Put-Image $s[0]
    [void](Open-Menu); Point-At -2; [Desk]::Click($false); Start-Sleep 2
    [Desk]::Drag(960, 516, $s[1], $s[2])
  }
  $r = Open-Menu; Say (Get-Spoken); Shoot 'normal' $r
  Point-At -3; Shoot 'hover-capture' $r
  Point-At -1; Shoot 'hover' $r
  Point-At 1; Shoot 'hover-quit' $r
  # Hide the pins with the menu, then look again
  Point-At -1; [Desk]::Click($false); Start-Sleep 2
  $r = Open-Menu; Shoot 'hidden' $r; Close-Menu
  Set-Night $true
  $r = Open-Menu; Point-At -1; Shoot 'night' $r
  [Desk]::Click($false); Start-Sleep 2
  # Clicking anywhere else closes it: on a pinned image, which never takes the focus, and on the desktop
  foreach ($spot in @(@('pin', 300, 300), @('desktop', 1850, 500))) {
    [void](Open-Menu); [void][Desk]::SetCursorPos($spot[1], $spot[2]); [Desk]::Click($false); Start-Sleep -Milliseconds 400
    Say "closed by a click on the $($spot[0]): $(-not (Get-Panel))"
  }
  # A second right click on the icon opens it afresh, once
  [void](Open-Menu); [Desk]::Click($true); Start-Sleep -Milliseconds 700
  Say "open after a second right click: $([bool](Get-Panel))"; Close-Menu
  Say "closed again: $(-not (Get-Panel))"
  # From the keyboard alone: Win+B goes to the notification area, the menu key opens the menu
  [void][Desk]::SetCursorPos(600, 500)
  [Desk]::Chord(0x5B, 0x42); Start-Sleep -Milliseconds 500
  foreach ($try in 1..5) {
    [Desk]::Key(0x5D); Start-Sleep -Milliseconds 600
    if (Get-Panel) { break }
    [Desk]::Key(0x1B); Start-Sleep -Milliseconds 200; [Desk]::Key(0x27); Start-Sleep -Milliseconds 200
  }
  if (Get-Panel) { Say "keyboard only, try $try"; Say (Get-Spoken); Shoot 'keyboard-only' (Get-Panel); Close-Menu } else { Say 'keyboard only: not opened' }
  # Scales
  foreach ($step in 1, 2, 3) {
    if (-not [Desk]::Scale($step)) { Say "scale step $step refused"; continue }
    Start-Sleep 3
    $r = Open-Menu
    $scale = [int][Math]::Round(100 * ($r.R - $r.L) / 264)
    Point-At -2; Shoot "night-$scale" $r; Close-Menu
    Set-Night $false; $r = Open-Menu; Shoot "day-$scale" $r; Close-Menu; Set-Night $true
  }
  # Film at 150%: open, look around, hide the pins, bring them back, close by clicking elsewhere
  [void][Desk]::Scale(2); Start-Sleep 2; Set-Night $false
  Start-Sleep 1
  [void][Desk]::SetCursorPos(1150, 700)
  [Desk]::Roll("$Out/film", 640, 360, 1280, 720, 30)
  Start-Sleep -Milliseconds 500
  function Film-Open { $t = Find-Icon; [Desk]::Glide([int](($t.L + $t.R) / 2), [int](($t.T + $t.B) / 2), 700); Start-Sleep -Milliseconds 250; [Desk]::Click($true); [void](Wait-Panel); Start-Sleep -Milliseconds 700 }
  function Film-Point($row) { $b = (Get-Rows)[$row]; [Desk]::Glide([int]($b.X + $b.Width * 0.5), [int]($b.Y + $b.Height * 0.55), 300); Start-Sleep -Milliseconds 350 }
  Film-Open; 4, 3, 2, 0, 1, 2, 3, 4 | ForEach-Object { Film-Point $_ }
  [Desk]::Click($false); Start-Sleep -Milliseconds 1300
  Film-Open; Film-Point 4; [Desk]::Click($false); Start-Sleep -Milliseconds 1300
  Film-Open; Film-Point 3; [Desk]::Glide(1000, 640, 500); Start-Sleep -Milliseconds 200; [Desk]::Click($false); Start-Sleep -Milliseconds 900
  [Desk]::Cut()
  # A hover long enough for the icon's own name to show must not leave that name on top of the menu
  [void][Desk]::Scale(0); Start-Sleep 2
  $t = Find-Icon; [Desk]::Glide([int](($t.L + $t.R) / 2), [int](($t.T + $t.B) / 2), 200); Start-Sleep -Milliseconds 150
  [Desk]::Click($true); $r = Wait-Panel; Start-Sleep 2; Shoot 'still' $r; Close-Menu
  Stop-App
  # What each row does, once, with the real pages. The main window starts WebView2, so this comes after the memory numbers.
  Start-App 'zh-CN' 12
  $r = Open-Menu; Point-At 2; Shoot 'news' $r; Say (Get-Spoken); Close-Menu
  $r = Open-Menu; Point-At -3; [Desk]::Click($false); Start-Sleep 7
  [Desk]::Shot("$Out/did-capture.png", 0, 0, 1920, 1080); Say "after capture: $([Desk]::Titles($app.Id))"; [Desk]::Key(0x1B); Start-Sleep 1
  [void](Open-Menu); Point-At 2; [Desk]::Click($false); Start-Sleep 7
  [Desk]::Shot("$Out/did-news.png", 0, 0, 1920, 1080); Say "after news: $([Desk]::Titles($app.Id))"
  [void](Open-Menu); Point-At 0; [Desk]::Click($false); Start-Sleep 2; Say "after open: $([Desk]::Titles($app.Id))"
  [void](Open-Menu); Point-At 1; [Desk]::Click($false)
  Say "quit ended the app: $($app.WaitForExit(15000))"
  Stop-App
  Start-App 'en' 12
  $r = Open-Menu; Point-At -3; Shoot 'english' $r; Close-Menu
} catch { Say "resolution: $_" }
[Desk]::Wallpaper((Resolve-Path "$PSScriptRoot/art/desk.jpg").Path)
# A quiet desktop: no icons, no search box, no notices.
[Desk]::ToggleIcons()
[Desk]::CloseNotices()
Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' SearchboxTaskbarMode 0 -Type DWord -ErrorAction SilentlyContinue
$exe = (Resolve-Path 'target/debug/kinshoko.exe').Path
$script:app = $null

function Put-Image($name) {
  $i = [Drawing.Image]::FromFile((Resolve-Path "$PSScriptRoot/art/$name").Path)
  for ($n = 0; $n -lt 5; $n++) { try { [Windows.Forms.Clipboard]::SetImage($i); break } catch { Start-Sleep -Milliseconds 200 } }
  $i.Dispose()
}
function Start-App([string]$lang = 'zh-CN', [int]$news = 0) {
  $env:KINSHOKO_DATA_DIR = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid())
  $env:KINSHOKO_INTERFACE_LANG = $lang
  $env:KINSHOKO_TRAY_NEWS = "$news"
  $script:app = Start-Process $exe -ArgumentList '--autostart' -PassThru -RedirectStandardOutput "$Out/stdout-$lang-$news.txt" -RedirectStandardError "$Out/stderr-$lang-$news.txt"
  $script:tray = Wait-Icon
  [Desk]::HideConsoles(); [Desk]::CloseNotices()
  Say "icon $($tray.L),$($tray.T) $($tray.R - $tray.L)x$($tray.B - $tray.T)"
}
function Stop-App { if (-not $app.HasExited) { $app.Kill(); [void]$app.WaitForExit(5000) }; Start-Sleep -Milliseconds 500 }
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
# Windows hides a new icon in the overflow flyout; show it on the taskbar, as an artist would.
function Show-Icon {
  foreach ($k in Get-ChildItem 'HKCU:\Control Panel\NotifyIconSettings' -ErrorAction SilentlyContinue) {
    if ((Get-ItemProperty $k.PSPath).ExecutablePath -like '*kinshoko.exe') { Set-ItemProperty $k.PSPath IsPromoted 1 -Type DWord }
  }
}
function Wait-Icon {
  for ($i = 0; $i -lt 100; $i++) {
    Start-Sleep -Milliseconds 300
    if ($app.HasExited) { throw "the app exited $($app.ExitCode)" }
    if (-not (Find-Icon)) { continue }
    Show-Icon; Start-Sleep 2
    return Find-Icon
  }
  throw 'no tray icon'
}
function Open-Menu {
  $t = Find-Icon
  [Desk]::Glide([int](($t.L + $t.R) / 2), [int](($t.T + $t.B) / 2), 200)
  Start-Sleep -Milliseconds 150
  [Desk]::Click($true)
  $r = Wait-Panel
  Start-Sleep -Milliseconds 600
  $r
}
function Get-Rows {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [Windows.Automation.AutomationElement]::FromHandle([Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value))
  @($root.FindAll('Children', [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.BoundingRectangle })
}
# Rows count from the top of the reading order; negative counts from the end.
function Point-At([int]$row) {
  $rows = Get-Rows
  $b = if ($row -lt 0) { $rows[$rows.Count + $row] } else { $rows[$row] }
  [Desk]::Glide([int]($b.X + $b.Width * 0.45), [int]($b.Y + $b.Height * 0.55), 260)
  Start-Sleep -Milliseconds 550
}
function Shoot($name, $r) {
  $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  [Desk]::Shot("$Out/$name-desktop.png", 0, 0, $s.Width, $s.Height)
  $m = [int](44 * ($r.R - $r.L) / 264)
  $bottom = [Math]::Min($r.B + $m, $s.Bottom)
  $right = [Math]::Min($r.R + $m, $s.Right)
  [Desk]::Shot("$Out/$name.png", $r.L - $m, $r.T - $m, $right - $r.L + $m, $bottom - $r.T + $m)
  Say "$name panel $($r.L),$($r.T) $($r.R - $r.L)x$($r.B - $r.T) foreground $([Desk]::GetForegroundWindow() -eq [Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value))"
}
function Close-Menu {
  [Desk]::Key(0x1B)
  for ($i = 0; $i -lt 40; $i++) { if (-not (Get-Panel)) { return }; Start-Sleep -Milliseconds 25 }
  Say 'Esc did not close the menu'
}
function Mem($when) {
  $p = Get-Process -Id $app.Id
  $web = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*$($env:KINSHOKO_DATA_DIR)*" -or $_.ParentProcessId -eq $app.Id })
  Say ("memory {0}: private {1:n1} MB, working set {2:n1} MB, handles {3}, webview processes {4}" -f $when, ($p.PrivateMemorySize64 / 1MB), ($p.WorkingSet64 / 1MB), $p.HandleCount, $web.Count)
}

try {
  Set-Night $false
  [Windows.Forms.Clipboard]::SetText('not an image')
  Start-App
  Start-Sleep 3
  Mem 'before the first menu'
  # No pins, no image
  $r = Open-Menu; Say (Get-Spoken); Shoot 'empty' $r; Mem 'menu open'; Close-Menu
  Start-Sleep 1; Mem 'after the first menu'
  1..20 | ForEach-Object { [void](Open-Menu); Close-Menu }
  Start-Sleep 1; Mem 'after 20 more, still no pins'
  1..20 | ForEach-Object { [void](Open-Menu); Close-Menu }
  Start-Sleep 1; Mem 'after 40 more'
  # Keyboard: the same menu from the arrow keys
  $r = Open-Menu; 1..3 | ForEach-Object { [Desk]::Key(0x28); Start-Sleep -Milliseconds 60 }; Start-Sleep -Milliseconds 300; Shoot 'keyboard' $r; Close-Menu
  # Pin three pictures from the menu itself
  $spots = @(@('a08.jpg', -700, -60), @('a12.jpg', 520, -260), @('a26.jpg', 520, 140))
  foreach ($s in $spots) {
    Put-Image $s[0]
    [void](Open-Menu); Point-At -2; [Desk]::Click($false); Start-Sleep 2
    [Desk]::Drag(960, 516, $s[1], $s[2])
  }
  $r = Open-Menu; Say (Get-Spoken); Shoot 'normal' $r
  Point-At -3; Shoot 'hover-capture' $r
  Point-At -1; Shoot 'hover' $r
  Point-At 1; Shoot 'hover-quit' $r
  # Hide the pins with the menu, then look again
  Point-At -1; [Desk]::Click($false); Start-Sleep 2
  $r = Open-Menu; Shoot 'hidden' $r; Close-Menu
  Set-Night $true
  $r = Open-Menu; Point-At -1; Shoot 'night' $r
  [Desk]::Click($false); Start-Sleep 2
  # Clicking anywhere else closes it: on a pinned image, which never takes the focus, and on the desktop
  foreach ($spot in @(@('pin', 300, 300), @('desktop', 1850, 500))) {
    [void](Open-Menu); [void][Desk]::SetCursorPos($spot[1], $spot[2]); [Desk]::Click($false); Start-Sleep -Milliseconds 400
    Say "closed by a click on the $($spot[0]): $(-not (Get-Panel))"
  }
  # A second right click on the icon opens it afresh, once
  [void](Open-Menu); [Desk]::Click($true); Start-Sleep -Milliseconds 700
  Say "open after a second right click: $([bool](Get-Panel))"; Close-Menu
  Say "closed again: $(-not (Get-Panel))"
  # From the keyboard alone: Win+B goes to the notification area, the menu key opens the menu
  [void][Desk]::SetCursorPos(600, 500)
  [Desk]::Chord(0x5B, 0x42); Start-Sleep -Milliseconds 500
  foreach ($try in 1..5) {
    [Desk]::Key(0x5D); Start-Sleep -Milliseconds 600
    if (Get-Panel) { break }
    [Desk]::Key(0x1B); Start-Sleep -Milliseconds 200; [Desk]::Key(0x27); Start-Sleep -Milliseconds 200
  }
  if (Get-Panel) { Say "keyboard only, try $try"; Say (Get-Spoken); Shoot 'keyboard-only' (Get-Panel); Close-Menu } else { Say 'keyboard only: not opened' }
  # Scales
  foreach ($step in 1, 2, 3) {
    if (-not [Desk]::Scale($step)) { Say "scale step $step refused"; continue }
    Start-Sleep 3
    $r = Open-Menu
    $scale = [int][Math]::Round(100 * ($r.R - $r.L) / 264)
    Point-At -2; Shoot "night-$scale" $r; Close-Menu
    Set-Night $false; $r = Open-Menu; Shoot "day-$scale" $r; Close-Menu; Set-Night $true
  }
  # Film at 150%: open, look around, hide the pins, bring them back, close by clicking elsewhere
  [void][Desk]::Scale(2); Start-Sleep 2; Set-Night $false
  Start-Sleep 1
  [void][Desk]::SetCursorPos(1150, 700)
  [Desk]::Roll("$Out/film", 640, 360, 1280, 720, 30)
  Start-Sleep -Milliseconds 500
  function Film-Open { $t = Find-Icon; [Desk]::Glide([int](($t.L + $t.R) / 2), [int](($t.T + $t.B) / 2), 700); Start-Sleep -Milliseconds 250; [Desk]::Click($true); [void](Wait-Panel); Start-Sleep -Milliseconds 700 }
  function Film-Point($row) { $b = (Get-Rows)[$row]; [Desk]::Glide([int]($b.X + $b.Width * 0.5), [int]($b.Y + $b.Height * 0.55), 300); Start-Sleep -Milliseconds 350 }
  Film-Open; 4, 3, 2, 0, 1, 2, 3, 4 | ForEach-Object { Film-Point $_ }
  [Desk]::Click($false); Start-Sleep -Milliseconds 1300
  Film-Open; Film-Point 4; [Desk]::Click($false); Start-Sleep -Milliseconds 1300
  Film-Open; Film-Point 3; [Desk]::Glide(1000, 640, 500); Start-Sleep -Milliseconds 200; [Desk]::Click($false); Start-Sleep -Milliseconds 900
  [Desk]::Cut()
  # Choosing the screenshot must not put the menu into the screenshot
  [void][Desk]::Scale(0); Start-Sleep 2
  $r = Open-Menu; Point-At -3; [Desk]::Click($false); Start-Sleep -Milliseconds 1500
  [Desk]::Shot("$Out/after-capture.png", 0, 0, 1920, 1080); [Desk]::Key(0x1B); Start-Sleep 1
  Stop-App
  Set-Night $false
  Start-App 'zh-CN' 12
  $r = Open-Menu; Point-At 2; Shoot 'news' $r; Say (Get-Spoken); Close-Menu
  Stop-App
  Start-App 'en' 12
  $r = Open-Menu; Point-At -1; Shoot 'english' $r; Close-Menu
} catch { Say "$_"; Say $_.ScriptStackTrace; [Desk]::Shot("$Out/failed.png", 0, 0, 1920, 1080) }
finally { if ($app) { Stop-App } }
Get-ChildItem "$Out/std*.txt" | ForEach-Object { Say $_.Name; Say (Get-Content $_ -Tail 30) }
if (Test-Path "$Out/failed.png") { exit 1 }
