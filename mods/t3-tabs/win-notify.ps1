param(
  [string]$Title = "Herdr",
  [string]$Body = "",
  [string]$Level = "info",
  [switch]$CompileOnly
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$dll = Join-Path $env:TEMP "herdr-t3-win-notify-v2.dll"
if (-not (Test-Path $dll)) {
  $src = @"
using System;
using System.Runtime.InteropServices;

public static class T3WinNotify {
  [StructLayout(LayoutKind.Sequential)]
  public struct FLASHWINFO {
    public uint cbSize;
    public IntPtr hwnd;
    public uint dwFlags;
    public uint uCount;
    public uint dwTimeout;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int left, top, right, bottom;
  }

  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool FlashWindowEx(ref FLASHWINFO f);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool fAltTab);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

  public static IntPtr Find(uint pid, IntPtr mainHandle) {
    if (mainHandle != IntPtr.Zero && IsWindowVisible(mainHandle)) return mainHandle;
    IntPtr best = IntPtr.Zero;
    long bestScore = -1;
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero) {
        RECT r;
        long score = IsIconic(h) ? 1 : 0;
        if (GetWindowRect(h, out r)) {
          long area = (long)(r.right - r.left) * (r.bottom - r.top);
          if (area > score) score = area;
        }
        if (score > bestScore) {
          bestScore = score;
          best = h;
        }
      }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  public static void Flash(IntPtr h) {
    var f = new FLASHWINFO {
      cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO)),
      hwnd = h,
      dwFlags = 15, // FLASHW_ALL | FLASHW_TIMERNOFG
      uCount = 0,
      dwTimeout = 0
    };
    FlashWindowEx(ref f);
  }

  public static void Activate(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
    else ShowWindow(h, 5); // SW_SHOW
    uint p1, p2;
    uint fg = GetWindowThreadProcessId(GetForegroundWindow(), out p1);
    uint target = GetWindowThreadProcessId(h, out p2);
    uint cur = GetCurrentThreadId();
    bool a1 = fg != 0 && fg != cur && AttachThreadInput(cur, fg, true);
    bool a2 = target != 0 && target != cur && target != fg && AttachThreadInput(cur, target, true);
    try {
      BringWindowToTop(h);
      SetForegroundWindow(h);
      SwitchToThisWindow(h, true);
    } finally {
      if (a2) AttachThreadInput(cur, target, false);
      if (a1) AttachThreadInput(cur, fg, false);
    }
  }
}
"@
  $tmp = "$dll.$PID.tmp"
  try {
    Add-Type -TypeDefinition $src -OutputAssembly $tmp
    Move-Item -LiteralPath $tmp -Destination $dll -Force -ErrorAction SilentlyContinue
  } catch {
    if (Test-Path $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    if (Test-Path $dll) { Add-Type -Path $dll } else { throw }
  }
} else {
  Add-Type -Path $dll
}

if ($CompileOnly) {
  Write-Output "COMPILED"
  exit 0
}

if ([string]::IsNullOrWhiteSpace($Body)) {
  $Body = if ([string]::IsNullOrWhiteSpace($Title)) { "Attention needed in Herdr" } else { $Title }
  $Title = "Herdr"
}
if ([string]::IsNullOrWhiteSpace($Title)) { $Title = "Herdr" }

$process = Get-Process -Name "herdr-app" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $process) { Write-Output "DISMISSED"; exit 0 }

$hwnd = [T3WinNotify]::Find([uint32]$process.Id, $process.MainWindowHandle)
if ($hwnd -ne [IntPtr]::Zero) {
  [T3WinNotify]::Flash($hwnd)
}

$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Text = "Herdr"
try {
  if ($process.Path) { $icon.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($process.Path) }
} catch {}
if (-not $icon.Icon) { $icon.Icon = [System.Drawing.SystemIcons]::Information }
$icon.Visible = $true

$script:result = "DISMISSED"
$onClick = {
  if ($hwnd -ne [IntPtr]::Zero) { [T3WinNotify]::Activate($hwnd) }
  $script:result = "CLICKED"
  [System.Windows.Forms.Application]::ExitThread()
}
$icon.add_BalloonTipClicked($onClick)
$icon.add_Click($onClick)

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$started = [DateTime]::UtcNow
$timer.add_Tick({
  $activeNow = ($hwnd -ne [IntPtr]::Zero) -and ([T3WinNotify]::GetForegroundWindow() -eq $hwnd)
  if ($activeNow -or (([DateTime]::UtcNow - $started).TotalSeconds -ge 120)) {
    [System.Windows.Forms.Application]::ExitThread()
  }
})
$timer.Start()

$kind = switch ($Level) {
  "error" { "Error" }
  "warning" { "Warning" }
  default { "Info" }
}
$icon.ShowBalloonTip(10000, $Title, $Body, [System.Windows.Forms.ToolTipIcon]::$kind)
[System.Windows.Forms.Application]::Run()

$timer.Stop()
$timer.Dispose()
$icon.Visible = $false
$icon.Dispose()
Write-Output $script:result
