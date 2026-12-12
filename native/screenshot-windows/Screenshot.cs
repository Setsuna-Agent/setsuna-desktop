using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

internal static class Screenshot {
    private struct Rect {
        public int Left, Top, Right, Bottom;
        public int Width { get { return Right - Left; } }
        public int Height { get { return Bottom - Top; } }
    }
    private delegate bool Visit(IntPtr hwnd, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out Rect value, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmFlush();
    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll")] private static extern bool BitBlt(IntPtr dest, int x, int y, int width, int height, IntPtr src, int srcX, int srcY, uint flags);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);

    private static bool FrameBounds(IntPtr hwnd, out Rect rect) {
        return DwmGetWindowAttribute(hwnd, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out rect, 16) == 0 && rect.Width > 0 && rect.Height > 0;
    }

    private static void ListWindows() {
        var windows = new List<object>();
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            int cloaked;
            Rect r;
            if (!IsWindowVisible(hwnd) || IsIconic(hwnd) ||
                (DwmGetWindowAttribute(hwnd, 14, out cloaked, 4) == 0 && cloaked != 0) || !FrameBounds(hwnd, out r)) return true;
            var name = new StringBuilder(256);
            GetClassName(hwnd, name, name.Capacity);
            switch (name.ToString()) {
                case "Progman": case "WorkerW": case "Shell_TrayWnd": case "Shell_SecondaryTrayWnd": return true;
            }
            windows.Add(new { id = hwnd.ToInt64().ToString(), x = r.Left, y = r.Top, width = r.Width, height = r.Height });
            return true;
        }, IntPtr.Zero);
        Console.Write(new JavaScriptSerializer().Serialize(windows));
    }

    private static bool CopyTo(Bitmap bitmap, Func<IntPtr, bool> draw) {
        using (var graphics = Graphics.FromImage(bitmap)) {
            var dc = graphics.GetHdc();
            try { return draw(dc); }
            finally { graphics.ReleaseHdc(dc); }
        }
    }

    private static void WriteImage(Bitmap image, ImageFormat format) {
        // GDI+ encoders need a seekable stream. The only output is the pipe to the requesting main process.
        using (var buffer = new MemoryStream()) {
            image.Save(buffer, format);
            buffer.WriteTo(Console.OpenStandardOutput());
        }
    }

    private static bool CaptureDisplay(int x, int y, int width, int height) {
        // Wait for a hidden owner to leave the composed desktop, then copy the pixels once.
        DwmFlush();
        var desktop = GetDC(IntPtr.Zero);
        if (desktop == IntPtr.Zero) return false;
        try {
            using (var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb)) {
                const uint copyLayeredWindows = 0x00CC0020 | 0x40000000; // SRCCOPY | CAPTUREBLT
                if (!CopyTo(bitmap, dc => BitBlt(dc, 0, 0, width, height, desktop, x, y, copyLayeredWindows))) return false;
                WriteImage(bitmap, ImageFormat.Bmp);
                return true;
            }
        } finally { ReleaseDC(IntPtr.Zero, desktop); }
    }

    private static bool CaptureWindow(IntPtr hwnd) {
        Rect outer, frame;
        if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || !GetWindowRect(hwnd, out outer) || !FrameBounds(hwnd, out frame)) return false;
        using (var bitmap = new Bitmap(outer.Width, outer.Height, PixelFormat.Format24bppRgb)) {
            // Ask only the chosen window for its backing content, even when another window covers it.
            if (!CopyTo(bitmap, dc => PrintWindow(hwnd, dc, 2 /* PW_RENDERFULLCONTENT */))) return false;
            var crop = new Rectangle(frame.Left - outer.Left, frame.Top - outer.Top, frame.Width, frame.Height);
            using (var visible = bitmap.Clone(crop, bitmap.PixelFormat)) WriteImage(visible, ImageFormat.Png);
            return true;
        }
    }

    private static int Main(string[] args) {
        try {
            SetThreadDpiAwarenessContext(new IntPtr(-4)); // PER_MONITOR_AWARE_V2, all rectangles in physical pixels.
            if (args.Length == 1 && args[0] == "windows") { ListWindows(); return 0; }
            if (args.Length == 5 && args[0] == "display") {
                return CaptureDisplay(int.Parse(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4])) ? 0 : 1;
            }
            if (args.Length == 2 && args[0] == "window") return CaptureWindow(new IntPtr(long.Parse(args[1]))) ? 0 : 1;
            return 1;
        } catch (Exception error) {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
