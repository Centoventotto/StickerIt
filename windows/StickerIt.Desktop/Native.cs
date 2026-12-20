using System.Runtime.InteropServices;

namespace StickerIt.Desktop;

internal static partial class Native
{
    public const int ASFW_ANY = -1;

    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_CAPTION_COLOR = 35;
    private const int DWMWA_TEXT_COLOR = 36;

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool AllowSetForegroundWindow(int processId);

    [LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    /// <summary>Title bar in the colours of the page (Windows 11; Windows 10 only switches to dark).</summary>
    public static void StyleTitleBar(IntPtr handle, bool dark, Color caption, Color text)
    {
        var darkValue = dark ? 1 : 0;
        DwmSetWindowAttribute(handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkValue, sizeof(int));
        var captionValue = ColorTranslator.ToWin32(caption);
        DwmSetWindowAttribute(handle, DWMWA_CAPTION_COLOR, ref captionValue, sizeof(int));
        var textValue = ColorTranslator.ToWin32(text);
        DwmSetWindowAttribute(handle, DWMWA_TEXT_COLOR, ref textValue, sizeof(int));
    }
}
