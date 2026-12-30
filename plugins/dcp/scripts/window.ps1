# Without -Handle: list top-level windows as JSON. With -Handle: save frames of that window only, one "<ms>" line per frame.
param([long]$Handle = 0, [string]$Out = '', [double]$Seconds = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
public static class DcpWindow {
  public struct Rect { public int L, T, R, B; }
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out Rect r, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  public static KeyValuePair<long, string>[] List() {
    var found = new List<KeyValuePair<long, string>>();
    EnumWindows((h, l) => {
      int cloaked;
      DwmGetWindowAttribute(h, 14, out cloaked, 4);
      var title = new StringBuilder(512);
      if (IsWindowVisible(h) && cloaked == 0 && GetWindowText(h, title, 512) > 0) found.Add(new KeyValuePair<long, string>(h.ToInt64(), title.ToString()));
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  // PW_RENDERFULLCONTENT (2) also draws GPU windows and windows hidden behind others.
  public static Bitmap Shot(IntPtr h) {
    Rect real, w, f;
    // Windows draw themselves at their own DPI, but the visible frame is reported in real pixels.
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    if (!GetWindowRect(h, out real)) throw new Exception("window closed");
    if (DwmGetWindowAttribute(h, 9, out f, 16) != 0) f = real;
    SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(h));
    GetWindowRect(h, out w);
    var scale = (double)(w.R - w.L) / Math.Max(1, real.R - real.L);
    Func<int, int> inset = n => (int)Math.Ceiling(Math.Max(0, n) * scale);
    using (var full = new Bitmap(Math.Max(1, w.R - w.L), Math.Max(1, w.B - w.T))) {
      using (var g = Graphics.FromImage(full)) {
        var dc = g.GetHdc();
        var ok = PrintWindow(h, dc, 2);
        g.ReleaseHdc(dc);
        if (!ok) throw new Exception("PrintWindow failed");
      }
      return full.Clone(Rectangle.FromLTRB(inset(f.L - real.L), inset(f.T - real.T), full.Width - inset(real.R - f.R), full.Height - inset(real.B - f.B)), full.PixelFormat);
    }
  }
}
'@
if (-not $Handle) {
  ConvertTo-Json -Compress @([DcpWindow]::List() | ForEach-Object { @{ handle = $_.Key; title = $_.Value; minimized = [DcpWindow]::IsIconic([IntPtr]$_.Key) } })
  exit
}
[DcpWindow]::Shot([IntPtr]$Handle).Dispose()
if ($Seconds) { [Console]::Error.WriteLine('recording started') }
$clock = [Diagnostics.Stopwatch]::StartNew()
$i = 0
do {
  $at = $clock.ElapsedMilliseconds
  $shot = [DcpWindow]::Shot([IntPtr]$Handle)
  $shot.Save((Join-Path $Out ('{0:d4}.png' -f $i)))
  $shot.Dispose()
  $i++
  $at
  $rest = 100 - ($clock.ElapsedMilliseconds - $at)
  if ($Seconds -and $rest -gt 0) { Start-Sleep -Milliseconds $rest }
} while ($clock.Elapsed.TotalSeconds -lt $Seconds)
