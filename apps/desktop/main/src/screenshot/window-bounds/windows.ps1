$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class ScreenshotWindows {
    private struct Rect { public int Left, Top, Right, Bottom; }
    private delegate bool Visit(IntPtr hwnd, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect value, int size);

    public static List<object> Read() {
        SetThreadDpiAwarenessContext(new IntPtr(-4)); // Per-monitor DPI aware v2, physical pixels.
        var windows = new List<object>();
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            int cloaked;
            Rect r;
            if (!IsWindowVisible(hwnd) || IsIconic(hwnd) ||
                (DwmGetWindowAttribute(hwnd, 14, out cloaked, 4) == 0 && cloaked != 0) ||
                DwmGetWindowAttribute(hwnd, 9, out r, 16) != 0 || r.Right <= r.Left || r.Bottom <= r.Top) return true;
            var name = new StringBuilder(256);
            GetClassName(hwnd, name, name.Capacity);
            switch (name.ToString()) {
                case "Progman": case "WorkerW": case "Shell_TrayWnd": case "Shell_SecondaryTrayWnd": return true;
            }
            windows.Add(new { id = hwnd.ToInt64().ToString(), x = r.Left, y = r.Top, width = r.Right - r.Left, height = r.Bottom - r.Top });
            return true;
        }, IntPtr.Zero);
        return windows;
    }
}
'@
ConvertTo-Json -InputObject @([ScreenshotWindows]::Read().ToArray()) -Compress
