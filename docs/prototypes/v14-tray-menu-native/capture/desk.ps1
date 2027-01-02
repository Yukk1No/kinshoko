# Shared by the capture scripts: screen size and scale, day and night, mouse and keys, screenshots.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing, System.Windows.Forms @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Desk {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct IconId { public int Size; public IntPtr Window; public uint Id; public Guid Guid; }
  [StructLayout(LayoutKind.Sequential)] public struct Input { public uint Type; public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, IntPtr e);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, int p, IntPtr v, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r);
  [DllImport("shell32.dll")] public static extern int Shell_NotifyIconGetRect(ref IconId id, out Rect r);
  [DllImport("dwmapi.dll")] static extern int DwmFlush();
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Mode {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; public short Spec, Driver, Size, Extra; public int Fields, X, Y, Orientation, Fixed;
    public short Color, Duplex, YRes, TT, Collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form; public short Log; public int Bits, Width, Height, Flags, Hz;
    public int A, B, C, D, E, F, G, H; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string d, int i, ref Mode m);
  public static string Modes() { var s = new StringBuilder(); var m = new Mode(); m.Size = (short)Marshal.SizeOf(m); for (int i = 0; EnumDisplaySettings(null, i, ref m); i++) if (m.Bits == 32) s.Append(m.Width + "x" + m.Height + " "); return s.ToString(); }
  public static void Aware() { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
  public static void Click(bool right) { mouse_event(right ? 8u : 2u, 0, 0, 0, IntPtr.Zero); Thread.Sleep(40); mouse_event(right ? 16u : 4u, 0, 0, 0, IntPtr.Zero); }
  public static void Key(byte k) { keybd_event(k, 0, 0, IntPtr.Zero); Thread.Sleep(20); keybd_event(k, 0, 2, IntPtr.Zero); }
  // Steps away from the recommended scale of this screen.
  public static bool Scale(int steps) { return SystemParametersInfo(0x9F, steps, IntPtr.Zero, 1); }
  public static void ThemeChanged() { IntPtr r; SendMessageTimeout(new IntPtr(0xffff), 0x1A, IntPtr.Zero, "ImmersiveColorSet", 2, 2000, out r); }
  [StructLayout(LayoutKind.Sequential)] struct CursorInfo { public int Size, Flags; public IntPtr Cursor; public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct IconInfo { public bool Icon; public int HotX, HotY; public IntPtr Mask, Color; }
  [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CursorInfo c);
  [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr c, out IconInfo i);
  [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr dc, int x, int y, IntPtr icon, int w, int h, uint step, IntPtr brush, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool SystemParametersInfo(uint a, int p, string v, uint f);
  public static void Wallpaper(string file) { SystemParametersInfo(20, 0, file, 3); }
  public static void Drag(int x, int y, int dx, int dy) {
    SetCursorPos(x, y); Thread.Sleep(80); mouse_event(2, 0, 0, 0, IntPtr.Zero); Thread.Sleep(80);
    for (int i = 1; i <= 20; i++) { SetCursorPos(x + dx * i / 20, y + dy * i / 20); Thread.Sleep(12); }
    Thread.Sleep(80); mouse_event(4, 0, 0, 0, IntPtr.Zero); Thread.Sleep(300);
  }
  // An unhurried hand: eases from where the pointer is.
  public static void Glide(int x, int y, int ms) {
    var p = System.Windows.Forms.Cursor.Position; var t = System.Diagnostics.Stopwatch.StartNew();
    while (t.ElapsedMilliseconds < ms) { double k = (double)t.ElapsedMilliseconds / ms; k = k * k * (3 - 2 * k); SetCursorPos((int)(p.X + (x - p.X) * k), (int)(p.Y + (y - p.Y) * k)); Thread.Sleep(7); }
    SetCursorPos(x, y);
  }
  static void Pointer(Graphics g, int x, int y) {
    var c = new CursorInfo(); c.Size = Marshal.SizeOf(c); IconInfo i;
    if (!GetCursorInfo(ref c) || c.Flags == 0 || !GetIconInfo(c.Cursor, out i)) return;
    IntPtr dc = g.GetHdc(); DrawIconEx(dc, c.X - i.HotX - x, c.Y - i.HotY - y, c.Cursor, 0, 0, 0, IntPtr.Zero, 3); g.ReleaseHdc(dc);
  }
  public static void Shot(string file, int x, int y, int w, int h) {
    DwmFlush();
    using (var b = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(b)) { g.CopyFromScreen(x, y, 0, 0, b.Size); Pointer(g, x, y); }
      b.Save(file, ImageFormat.Png);
    }
  }
}
'@
[Desk]::Aware()

function Set-Night([bool]$night) {
  $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
  foreach ($name in 'AppsUseLightTheme', 'SystemUsesLightTheme') {
    Set-ItemProperty $key $name ([int](-not $night)) -Type DWord
  }
  [Desk]::ThemeChanged()
  Start-Sleep -Milliseconds 1500
}
function Get-Panel {
  $h = [Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value)
  if ($h -eq [IntPtr]::Zero -or -not [Desk]::IsWindowVisible($h)) { return $null }
  $r = New-Object Desk+Rect
  [void][Desk]::GetWindowRect($h, [ref]$r)
  $r
}
function Wait-Panel([int]$ms = 5000) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($clock.ElapsedMilliseconds -lt $ms) {
    $r = Get-Panel
    if ($r) { return $r }
    Start-Sleep -Milliseconds 10
  }
  throw 'the menu did not open'
}
# Everything a screen reader gets from the open menu.
function Get-Spoken {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $h = [Desk]::FindWindow('KinshokoTrayMenu', [NullString]::Value)
  $root = [Windows.Automation.AutomationElement]::FromHandle($h)
  "$($root.Current.ControlType.ProgrammaticName) '$($root.Current.Name)' $($root.Current.BoundingRectangle)"
  foreach ($e in $root.FindAll('Children', [Windows.Automation.Condition]::TrueCondition)) {
    $c = $e.Current
    "  $($c.ControlType.ProgrammaticName) '$($c.Name)' keys='$($c.AcceleratorKey)' enabled=$($c.IsEnabled) focus=$($c.HasKeyboardFocus) $($c.BoundingRectangle)"
  }
}
