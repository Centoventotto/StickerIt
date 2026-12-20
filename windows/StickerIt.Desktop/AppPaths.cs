using System.Text.Json;

namespace StickerIt.Desktop;

internal static class AppPaths
{
    /// <summary>
    /// %LOCALAPPDATA%\StickerIt: page data (WebView2), tools for links, downloads.
    /// STICKERIT_DATA_DIR moves it elsewhere (for tests).
    /// </summary>
    public static string Data { get; } = Directory.CreateDirectory(
        Environment.GetEnvironmentVariable("STICKERIT_DATA_DIR") is { Length: > 0 } custom
            ? custom
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StickerIt")).FullName;

    public static string Sub(string name) => Directory.CreateDirectory(Path.Combine(Data, name)).FullName;

    public static string Downloads => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

    /// <summary>A name that is valid as a Windows file name and still readable.</summary>
    public static string SafeFileName(string name, string fallback = "file")
    {
        var invalid = Path.GetInvalidFileNameChars();
        var cleaned = new string(name.Select(c => invalid.Contains(c) || char.IsControl(c) ? ' ' : c).ToArray()).Trim().TrimStart('.').TrimEnd('.', ' ');
        while (cleaned.Contains("  ", StringComparison.Ordinal)) cleaned = cleaned.Replace("  ", " ", StringComparison.Ordinal);
        if (cleaned.Length == 0) return fallback;
        return cleaned.Length <= 120 ? cleaned : cleaned[..120].TrimEnd();
    }
}

/// <summary>Window position and the last theme, so the window opens as it was left.</summary>
internal sealed class WindowSettings
{
    private static readonly string FilePath = Path.Combine(AppPaths.Data, "window.json");

    public int X { get; set; }
    public int Y { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public bool Maximized { get; set; }
    public bool Dark { get; set; }
    public string Top { get; set; } = "#f5f5f3";
    public string Bottom { get; set; } = "#ffffff";
    public string? SaveFolder { get; set; }

    public static WindowSettings Load()
    {
        try
        {
            if (File.Exists(FilePath)) return JsonSerializer.Deserialize<WindowSettings>(File.ReadAllText(FilePath)) ?? new WindowSettings();
        }
        catch (Exception)
        {
            // A damaged file: start from the defaults.
        }
        return new WindowSettings();
    }

    public void Save()
    {
        try
        {
            File.WriteAllText(FilePath, JsonSerializer.Serialize(this));
        }
        catch (Exception)
        {
            // Not worth bothering anyone about.
        }
    }

    public static Color ParseColor(string? value, Color fallback)
    {
        try
        {
            return string.IsNullOrWhiteSpace(value) ? fallback : ColorTranslator.FromHtml(value.Trim());
        }
        catch (Exception)
        {
            return fallback;
        }
    }
}
