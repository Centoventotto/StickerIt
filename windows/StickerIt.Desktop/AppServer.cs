using System.Collections.Concurrent;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Web;
using Microsoft.Web.WebView2.Core;

namespace StickerIt.Desktop;

/// <summary>An error whose message is meant for the person using the program (in Italian).</summary>
internal sealed class UserException(string message) : Exception(message);

/// <summary>
/// Everything the page loads from https://app.stickerit: the web app (embedded in the program)
/// and the /api/... calls of web/src/platform/host.ts.
/// </summary>
internal sealed class AppServer : IDisposable
{
    public const string Host = "app.stickerit";

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly MainForm form;
    private readonly Dictionary<string, string> resources = new(StringComparer.OrdinalIgnoreCase);
    private readonly ServedFiles files = new();
    private readonly LinkDownloader links;
    private readonly PhoneShare phoneShare = new();
    private readonly List<string> queuedPaths = [];
    private bool pageReady;

    public AppServer(MainForm form)
    {
        this.form = form;
        links = new LinkDownloader(files);
        foreach (var name in Assembly.GetExecutingAssembly().GetManifestResourceNames())
        {
            if (name.StartsWith("www/", StringComparison.Ordinal)) resources[name[4..].Replace('\\', '/')] = name;
        }
    }

    public static bool IsAppUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && uri.Host.Equals(Host, StringComparison.OrdinalIgnoreCase);

    public void Dispose()
    {
        links.Dispose();
        phoneShare.Dispose();
        files.Dispose();
    }

    // MARK: - Files opened with the program

    public void QueueIncoming(IEnumerable<string> paths) => queuedPaths.AddRange(paths);

    /// <summary>On the UI thread: hands files to the page, or keeps them until it is ready.</summary>
    public void DeliverIncoming(IEnumerable<string> paths)
    {
        var existing = paths.Where(File.Exists).ToList();
        if (existing.Count == 0) return;
        if (!pageReady)
        {
            queuedPaths.AddRange(existing);
            return;
        }
        var items = existing.Select(path => files.PublishExisting(path)).ToArray();
        PostEvent("incoming", new { files = items, links = Array.Empty<string>() });
    }

    public void PageReloading() => pageReady = false;

    private void PostEvent(string type, object data)
    {
        form.Core?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type, data }, JsonOptions));
    }

    // MARK: - Requests

    public async void OnWebResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var core = form.Core;
        if (core == null || !Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri)) return;
        var path = Uri.UnescapeDataString(uri.AbsolutePath);

        if (!path.StartsWith("/api/", StringComparison.Ordinal))
        {
            e.Response = StaticFile(core, path);
            return;
        }

        var deferral = e.GetDeferral();
        try
        {
            var method = e.Request.Method;
            var body = ReadBody(e.Request.Content);
            // Leave WebView2's event first: a "Save as" window must not open inside it.
            await Task.Yield();
            e.Response = await HandleApiAsync(core, method, path[5..], HttpUtility.ParseQueryString(uri.Query), body);
        }
        catch (UserException error)
        {
            e.Response = Json(core, new { error = error.Message }, 400);
        }
        catch (Exception error)
        {
            e.Response = Json(core, new { error = $"Operazione non riuscita: {error.Message}" }, 500);
        }
        finally
        {
            deferral.Complete();
        }
    }

    private CoreWebView2WebResourceResponse StaticFile(CoreWebView2 core, string path)
    {
        var relative = path.TrimStart('/');
        if (relative.Length == 0) relative = "index.html";
        if (!resources.TryGetValue(relative, out var name)) return Text(core, "Not found", 404);
        var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (stream == null) return Text(core, "Not found", 404);
        return core.Environment.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {MimeType(relative)}\r\nCache-Control: no-cache");
    }

    private async Task<CoreWebView2WebResourceResponse> HandleApiAsync(
        CoreWebView2 core, string method, string route, System.Collections.Specialized.NameValueCollection query, byte[] body)
    {
        switch (method, route)
        {
            case ("GET", "info"):
                return Json(core, new { version = Application.ProductVersion, lanAddress = Network.LanAddress()?.ToString() });

            case ("POST", "ready"):
            {
                pageReady = true;
                var paths = queuedPaths.ToList();
                queuedPaths.Clear();
                var response = Json(core, new { ok = true });
                if (paths.Count > 0) form.BeginInvoke(() => DeliverIncoming(paths));
                return response;
            }

            case ("POST", "theme"):
            {
                var json = JsonNode.Parse(body) ?? throw new UserException("Richiesta non valida.");
                form.ApplyTheme(json["dark"]?.GetValue<bool>() ?? false, json["top"]?.GetValue<string>() ?? "", json["bottom"]?.GetValue<string>() ?? "");
                return Json(core, new { ok = true });
            }

            case ("POST", "open"):
            {
                var json = JsonNode.Parse(body);
                MainForm.OpenExternal(json?["url"]?.GetValue<string>() ?? "");
                return Json(core, new { ok = true });
            }

            case ("POST", "link/start"):
            {
                var json = JsonNode.Parse(body) ?? throw new UserException("Richiesta non valida.");
                var url = json["url"]?.GetValue<string>()?.Trim() ?? "";
                if (!Uri.TryCreate(url, UriKind.Absolute, out var link) || (link.Scheme != Uri.UriSchemeHttp && link.Scheme != Uri.UriSchemeHttps))
                {
                    throw new UserException("Incolla un link completo, che inizia con https://");
                }
                var audioOnly = json["mode"]?.GetValue<string>() == "audio";
                return Json(core, new { id = links.Start(url, audioOnly) });
            }

            case ("GET", "link/status"):
                return Json(core, links.Status(query["id"] ?? ""));

            case ("POST", "link/cancel"):
                links.Cancel(query["id"] ?? "");
                return Json(core, new { ok = true });

            case ("POST", "save"):
                return Json(core, new { saved = await SaveAsync(query["name"] ?? "file", body) });

            case ("POST", "share"):
                return Json(core, phoneShare.Start(body, query["name"] ?? "Pacchetto"));

            case ("POST", "share/stop"):
                phoneShare.Stop();
                return Json(core, new { ok = true });
        }

        if (method == "GET" && route.StartsWith("files/", StringComparison.Ordinal))
        {
            var token = route["files/".Length..].Split('/')[0];
            var served = files.Open(token);
            if (served == null) return Text(core, "Il file non è più disponibile.", 404);
            return core.Environment.CreateWebResourceResponse(served.Value.Stream, 200, "OK", $"Content-Type: {served.Value.Mime}\r\nCache-Control: no-store");
        }

        return Json(core, new { error = "Funzione non disponibile in questa versione del programma." }, 404);
    }

    // MARK: - Save as

    private async Task<bool> SaveAsync(string name, byte[] body)
    {
        var fileName = AppPaths.SafeFileName(name);
        var extension = Path.GetExtension(fileName).ToLowerInvariant();
        using var dialog = new SaveFileDialog
        {
            FileName = fileName,
            Filter = FilterFor(extension),
            DefaultExt = extension.TrimStart('.'),
            AddExtension = true,
            OverwritePrompt = true,
            InitialDirectory = Directory.Exists(form.Settings.SaveFolder) ? form.Settings.SaveFolder : AppPaths.Downloads,
            Title = "Salva",
        };
        if (dialog.ShowDialog(form) != DialogResult.OK) return false;
        await File.WriteAllBytesAsync(dialog.FileName, body);
        form.Settings.SaveFolder = Path.GetDirectoryName(dialog.FileName);
        form.Settings.Save();
        return true;
    }

    private static string FilterFor(string extension) => extension switch
    {
        ".stickerit" => "Pacchetto StickerIt (*.stickerit)|*.stickerit",
        ".mp4" => "Video MP4 (*.mp4)|*.mp4",
        ".zip" => "Archivio ZIP (*.zip)|*.zip",
        ".webp" => "Immagine WebP (*.webp)|*.webp",
        ".opus" => "Audio Opus (*.opus)|*.opus",
        ".png" => "Immagine PNG (*.png)|*.png",
        _ => "Tutti i file (*.*)|*.*",
    };

    // MARK: - Responses

    private static byte[] ReadBody(Stream? content)
    {
        if (content == null) return [];
        using var memory = new MemoryStream();
        content.CopyTo(memory);
        return memory.ToArray();
    }

    private static CoreWebView2WebResourceResponse Json(CoreWebView2 core, object value, int status = 200)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(value, JsonOptions);
        return core.Environment.CreateWebResourceResponse(
            new MemoryStream(bytes), status, status < 400 ? "OK" : "Error", "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store");
    }

    private static CoreWebView2WebResourceResponse Text(CoreWebView2 core, string text, int status) =>
        core.Environment.CreateWebResourceResponse(
            new MemoryStream(Encoding.UTF8.GetBytes(text)), status, status < 400 ? "OK" : "Not Found", "Content-Type: text/plain; charset=utf-8");

    public static string MimeType(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" => "text/html; charset=utf-8",
        ".js" or ".mjs" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" or ".map" => "application/json",
        ".txt" => "text/plain; charset=utf-8",
        ".wasm" => "application/wasm",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".webp" => "image/webp",
        ".ico" => "image/x-icon",
        ".woff2" => "font/woff2",
        ".woff" => "font/woff",
        ".ttf" => "font/ttf",
        ".mp4" or ".m4v" => "video/mp4",
        ".mov" => "video/quicktime",
        ".webm" => "video/webm",
        ".mkv" => "video/x-matroska",
        ".mp3" => "audio/mpeg",
        ".m4a" or ".aac" => "audio/mp4",
        ".ogg" or ".opus" => "audio/ogg",
        ".wav" => "audio/wav",
        ".flac" => "audio/flac",
        ".gif" => "image/gif",
        ".stickerit" => "application/vnd.stickerit+json",
        _ => "application/octet-stream",
    };
}

/// <summary>Files the page reads at /api/files/&lt;token&gt;/&lt;name&gt;: downloads and files opened with the program.</summary>
internal sealed class ServedFiles : IDisposable
{
    private readonly ConcurrentDictionary<string, (string Path, string Mime)> entries = new();
    private readonly string root = AppPaths.Sub("downloads");

    public ServedFiles() => Clear();

    /// <summary>An empty folder for one download; deleted when the program closes or starts again.</summary>
    public string NewFolder() => Directory.CreateDirectory(Path.Combine(root, Guid.NewGuid().ToString("N"))).FullName;

    /// <summary>Makes <paramref name="path"/> readable by the page; returns <c>{url, name}</c>.</summary>
    public object Publish(string path, string name, string mime)
    {
        var token = Guid.NewGuid().ToString("N");
        entries[token] = (path, mime);
        return new { url = $"https://{AppServer.Host}/api/files/{token}/{Uri.EscapeDataString(name)}", name };
    }

    /// <summary>A file of the user's (opened with the program): served from where it is.</summary>
    public object PublishExisting(string path) => Publish(path, Path.GetFileName(path), AppServer.MimeType(path));

    public (Stream Stream, string Mime)? Open(string token)
    {
        if (!entries.TryGetValue(token, out var entry)) return null;
        try
        {
            return (new FileStream(entry.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete), entry.Mime);
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }

    public void Dispose() => Clear();

    private void Clear()
    {
        entries.Clear();
        foreach (var folder in Directory.EnumerateDirectories(root))
        {
            try
            {
                Directory.Delete(folder, true);
            }
            catch (Exception)
            {
                // Still in use (a download being cancelled): it goes next time.
            }
        }
    }
}
