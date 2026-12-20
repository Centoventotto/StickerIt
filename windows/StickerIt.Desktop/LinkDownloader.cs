using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;

namespace StickerIt.Desktop;

/// <summary>
/// Links (YouTube and the other sites yt-dlp reads) downloaded on this computer. Same rules as
/// the Android app: video and audio as separate files (the page reads both, no merging needed),
/// at most 720p, or the audio with the cover for "Solo audio e copertina".
/// </summary>
internal sealed class LinkDownloader(ServedFiles files) : IDisposable
{
    private const string ProgressPrefix = "SIT ";

    private static readonly HttpClient Http = CreateClient();

    private readonly LinkTools tools = new();
    private readonly ConcurrentDictionary<string, Job> jobs = new();
    private readonly SemaphoreSlim slots = new(2);

    public string Start(string url, bool audioOnly)
    {
        var job = new Job(url, audioOnly);
        jobs[job.Id] = job;
        _ = Task.Run(() => RunAsync(job));
        return job.Id;
    }

    public object Status(string id)
    {
        if (!jobs.TryGetValue(id, out var job)) throw new UserException("Questo download non esiste più: riprova.");
        return job.Snapshot();
    }

    public void Cancel(string id)
    {
        if (jobs.TryGetValue(id, out var job)) job.Cancel();
    }

    public void Dispose()
    {
        foreach (var job in jobs.Values) job.Cancel();
    }

    // MARK: - One download

    private sealed class Job(string url, bool audioOnly)
    {
        private readonly CancellationTokenSource cancellation = new();
        private readonly List<object> files = [];
        private string state = "preparing";
        private double? progress;
        private string message = "Leggo il link…";
        private string? title;

        public string Id { get; } = Guid.NewGuid().ToString("N");

        public string Url { get; } = url;

        public bool AudioOnly { get; } = audioOnly;

        public CancellationToken Token => cancellation.Token;

        public void Set(string newState, string newMessage, double? newProgress)
        {
            lock (this)
            {
                if (state is "done" or "error" or "cancelled") return;
                state = newState;
                message = newMessage;
                progress = newProgress;
            }
        }

        public void SetTitle(string? value)
        {
            lock (this) title = value;
        }

        public void Finish(IEnumerable<object> published)
        {
            lock (this)
            {
                files.AddRange(published);
                state = "done";
                message = "Download completato.";
                progress = 1;
            }
        }

        public void Fail(string newState, string newMessage)
        {
            lock (this)
            {
                if (state is "done" or "error" or "cancelled") return;
                state = newState;
                message = newMessage;
                progress = null;
            }
        }

        public object Snapshot()
        {
            lock (this) return new { state, progress, message, title, files = files.ToArray() };
        }

        public void Cancel()
        {
            try
            {
                cancellation.Cancel();
            }
            catch (ObjectDisposedException)
            {
            }
        }
    }

    /// <summary>A format to download, with the name the page sees.</summary>
    private sealed record Part(string FormatId, string BaseName, string Label, long? Size);

    private async Task RunAsync(Job job)
    {
        var token = job.Token;
        try
        {
            await slots.WaitAsync(token);
            try
            {
                await tools.EnsureAsync((message, progress) => job.Set("preparing", message, progress), token);
                job.Set("preparing", "Leggo il link…", null);

                var folder = files.NewFolder();
                var infoFile = await ReadInfoAsync(job, folder, token);
                using var info = JsonDocument.Parse(await File.ReadAllBytesAsync(infoFile, token));
                var root = info.RootElement;
                job.SetTitle(Text(root, "title"));

                var (parts, covers) = Plan(root, job.AudioOnly);
                var published = new List<object>();
                var weights = Weights(parts);
                var completed = 0.0;
                for (var index = 0; index < parts.Count; index++)
                {
                    var part = parts[index];
                    var weight = weights[index];
                    var before = completed;
                    job.Set("downloading", $"Scarico {part.Label}…", before);
                    var path = await DownloadPartAsync(infoFile, folder, index, part, fraction => job.Set("downloading", $"Scarico {part.Label}…", before + weight * fraction), token);
                    completed += weight;
                    var name = part.BaseName + Path.GetExtension(path).ToLowerInvariant();
                    published.Add(files.Publish(path, name, AppServer.MimeType(name)));
                }

                if (covers.Count > 0)
                {
                    job.Set("processing", "Scarico la copertina…", completed);
                    var cover = await DownloadCoverAsync(covers, folder, token);
                    if (cover != null) published.Add(files.Publish(cover, Path.GetFileName(cover), AppServer.MimeType(cover)));
                }

                job.Finish(published);
            }
            finally
            {
                slots.Release();
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested)
        {
            job.Fail("cancelled", "Download annullato.");
        }
        catch (UserException error)
        {
            job.Fail("error", error.Message);
        }
        catch (HttpRequestException)
        {
            job.Fail("error", "Connessione non riuscita: controlla Internet e riprova.");
        }
        catch (Exception error)
        {
            job.Fail("error", $"Download non riuscito: {error.Message}");
        }
    }

    // MARK: - yt-dlp

    private IEnumerable<string> CommonArguments() =>
    [
        "--ignore-config",
        "--no-warnings",
        "--no-mtime",
        "--socket-timeout", "30",
        "--retries", "3",
        "--cache-dir", tools.Cache,
        "--js-runtimes", $"deno:{tools.Deno}",
    ];

    /// <summary>Reads the link once (title, duration, formats) into an info file.</summary>
    private async Task<string> ReadInfoAsync(Job job, string folder, CancellationToken token)
    {
        var arguments = CommonArguments().Concat(
        [
            "--skip-download",
            "--write-info-json",
            "--no-write-playlist-metafiles",
            "--no-playlist",
            "--playlist-items", "1",
            "-o", Path.Combine(folder, "info.%(ext)s"),
            "--",
            job.Url,
        ]);
        var errors = await RunAsync(tools.YtDlp, arguments, null, token);
        return Directory.EnumerateFiles(folder, "*.info.json").FirstOrDefault() ?? throw new UserException(Describe(errors));
    }

    private async Task<string> DownloadPartAsync(string infoFile, string folder, int index, Part part, Action<double> onProgress, CancellationToken token)
    {
        var baseName = $"part{index}";
        var arguments = CommonArguments().Concat(
        [
            "--load-info-json", infoFile,
            "-f", part.FormatId,
            "-o", Path.Combine(folder, baseName + ".%(ext)s"),
            "--no-part",
            "--newline",
            "--progress-template", $"download:{ProgressPrefix}%(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
        ]);
        var errors = await RunAsync(tools.YtDlp, arguments, line =>
        {
            if (!line.StartsWith(ProgressPrefix, StringComparison.Ordinal)) return;
            var values = line[ProgressPrefix.Length..].Split(' ');
            if (values.Length < 3 || !double.TryParse(values[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var done)) return;
            var total = double.TryParse(values[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var exact) ? exact
                : double.TryParse(values[2], NumberStyles.Float, CultureInfo.InvariantCulture, out var estimate) ? estimate : 0;
            if (total > 0) onProgress(Math.Clamp(done / total, 0, 1));
        }, token);

        var file = Directory.EnumerateFiles(folder, baseName + ".*")
            .FirstOrDefault(path => !path.EndsWith(".json", StringComparison.OrdinalIgnoreCase)
                && !path.EndsWith(".part", StringComparison.OrdinalIgnoreCase)
                && !path.EndsWith(".ytdl", StringComparison.OrdinalIgnoreCase));
        if (file == null || new FileInfo(file).Length == 0) throw new UserException(Describe(errors));
        return file;
    }

    /// <summary>Runs a tool without a window; returns what it wrote on the error stream.</summary>
    private static async Task<string> RunAsync(string executable, IEnumerable<string> arguments, Action<string>? onLine, CancellationToken token)
    {
        var start = new ProcessStartInfo(executable)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = Path.GetDirectoryName(executable)!,
        };
        foreach (var argument in arguments) start.ArgumentList.Add(argument);
        start.Environment["PYTHONUTF8"] = "1";
        start.Environment["PYTHONIOENCODING"] = "utf-8";

        using var process = new Process { StartInfo = start };
        var errors = new StringBuilder();
        process.OutputDataReceived += (_, e) =>
        {
            if (e.Data != null) onLine?.Invoke(e.Data);
        };
        process.ErrorDataReceived += (_, e) =>
        {
            if (e.Data == null) return;
            lock (errors) errors.AppendLine(e.Data);
        };
        try
        {
            process.Start();
        }
        catch (System.ComponentModel.Win32Exception)
        {
            throw new UserException("Non riesco ad avviare yt-dlp: forse l'antivirus lo blocca. Riprova o controlla la quarantena dell'antivirus.");
        }
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        using (token.Register(() =>
        {
            try
            {
                process.Kill(true);
            }
            catch (Exception)
            {
                // Already gone.
            }
        }))
        {
            await process.WaitForExitAsync(CancellationToken.None);
        }
        token.ThrowIfCancellationRequested();
        lock (errors) return errors.ToString();
    }

    // MARK: - What to download

    private sealed record Format(
        string Id, string VideoCodec, string AudioCodec, int? Height, double? Fps, double? Bitrate, long? Size,
        string Protocol, int LanguagePreference, bool Drc, bool Hdr, bool Drm)
    {
        public bool HasVideo => VideoCodec != "none";

        public bool HasAudio => AudioCodec != "none";

        public bool Progressive => Protocol is "https" or "http";
    }

    private static (List<Part> Parts, List<string> Covers) Plan(JsonElement info, bool audioOnly)
    {
        var liveStatus = Text(info, "live_status");
        if (liveStatus is "is_live" or "is_upcoming" || Bool(info, "is_live"))
        {
            throw new UserException("Le dirette non si possono scaricare: riprova quando sono finite.");
        }

        var duration = Number(info, "duration");
        var formats = Formats(info);
        var parts = new List<Part>();
        var covers = new List<string>();

        if (!audioOnly)
        {
            if (duration > 60 * 60)
            {
                throw new UserException("Il video dura più di un'ora: scegli \"Solo audio e copertina\" oppure un video più breve.");
            }
            var maxHeight = duration switch
            {
                null => 480,
                <= 300 => 720,
                <= 1200 => 480,
                _ => 360,
            };
            var video = PickVideo(formats.Where(f => f.HasVideo && !f.HasAudio), maxHeight);
            var audio = PickAudio(formats.Where(f => f.HasAudio && !f.HasVideo));
            if (video != null && audio != null)
            {
                parts.Add(new Part(video.Id, "video", "il video", video.Size));
                parts.Add(new Part(audio.Id, "audio", "l'audio", audio.Size));
            }
            else
            {
                var muxed = PickVideo(formats.Where(f => f.HasVideo && f.HasAudio), maxHeight)
                    ?? throw new UserException("Non trovo un video scaricabile per questo link.");
                parts.Add(new Part(muxed.Id, "video", "il video", muxed.Size));
            }
        }
        else
        {
            if (duration > 3 * 60 * 60) throw new UserException("Il contenuto dura più di tre ore: scegline uno più breve.");
            var audio = PickAudio(formats.Where(f => f.HasAudio && !f.HasVideo))
                ?? throw new UserException("Non trovo un audio separato per questo link: scegli \"Video\".");
            parts.Add(new Part(audio.Id, "audio", "l'audio", audio.Size));
            covers.AddRange(Covers(info));
        }
        return (parts, covers);
    }

    private static List<Format> Formats(JsonElement info)
    {
        var list = new List<Format>();
        if (info.TryGetProperty("formats", out var formats) && formats.ValueKind == JsonValueKind.Array)
        {
            foreach (var format in formats.EnumerateArray()) list.Add(ReadFormat(format));
        }
        else if (Text(info, "url") != null)
        {
            // A single file (a direct link): the info is the format.
            list.Add(ReadFormat(info) with { Id = Text(info, "format_id") ?? "best" });
        }
        return list.Where(f => !f.Drm && f.Id.Length > 0 && (f.HasVideo || f.HasAudio)).ToList();
    }

    private static Format ReadFormat(JsonElement format)
    {
        var id = Text(format, "format_id") ?? "";
        var note = Text(format, "format_note") ?? "";
        var size = Number(format, "filesize") ?? Number(format, "filesize_approx");
        return new Format(
            id,
            (Text(format, "vcodec") ?? "unknown").ToLowerInvariant(),
            (Text(format, "acodec") ?? "unknown").ToLowerInvariant(),
            (int?)Number(format, "height"),
            Number(format, "fps"),
            Number(format, "tbr") ?? Number(format, "abr") ?? Number(format, "vbr"),
            size is > 0 ? (long)size : null,
            Text(format, "protocol") ?? "https",
            (int?)Number(format, "language_preference") ?? -1,
            id.EndsWith("-drc", StringComparison.OrdinalIgnoreCase) || note.Contains("DRC", StringComparison.Ordinal),
            (Text(format, "dynamic_range") ?? "SDR") != "SDR",
            Bool(format, "has_drm"));
    }

    /// <summary>The tallest picture up to <paramref name="maxHeight"/>; H.264 is the lightest to decode.</summary>
    private static Format? PickVideo(IEnumerable<Format> candidates, int maxHeight)
    {
        var list = candidates.Where(f => f.Progressive).ToList();
        if (list.Count == 0) list = candidates.ToList();
        var fitting = list.Where(f => f.Height is null || f.Height <= maxHeight).ToList();
        if (fitting.Count == 0) return list.OrderBy(f => f.Height ?? int.MaxValue).ThenBy(f => f.Bitrate ?? double.MaxValue).FirstOrDefault();
        return fitting
            .OrderByDescending(f => f.Height ?? 0)
            .ThenByDescending(f => f.Fps is null or <= 30)
            .ThenBy(f => f.Hdr)
            .ThenByDescending(f => VideoCodecRank(f.VideoCodec))
            .ThenBy(f => f.Bitrate ?? double.MaxValue)
            .FirstOrDefault();
    }

    /// <summary>The original language track; Opus, then AAC or MP3; the highest bitrate.</summary>
    private static Format? PickAudio(IEnumerable<Format> candidates)
    {
        var list = candidates.Where(f => f.Progressive).ToList();
        if (list.Count == 0) list = candidates.ToList();
        return list
            .OrderByDescending(f => f.LanguagePreference)
            .ThenBy(f => f.Drc)
            .ThenByDescending(f => AudioCodecRank(f.AudioCodec))
            .ThenByDescending(f => f.Bitrate ?? 0)
            .FirstOrDefault();
    }

    private static int VideoCodecRank(string codec) =>
        codec.StartsWith("avc1", StringComparison.Ordinal) || codec.StartsWith("h264", StringComparison.Ordinal) ? 3
        : codec.StartsWith("vp09", StringComparison.Ordinal) || codec.StartsWith("vp9", StringComparison.Ordinal) ? 2
        : codec.StartsWith("av01", StringComparison.Ordinal) ? 1
        : 0;

    private static int AudioCodecRank(string codec) =>
        codec.StartsWith("opus", StringComparison.Ordinal) ? 3
        : codec.StartsWith("mp4a", StringComparison.Ordinal) || codec.StartsWith("aac", StringComparison.Ordinal) || codec.StartsWith("mp3", StringComparison.Ordinal) ? 2
        : codec.StartsWith("vorbis", StringComparison.Ordinal) ? 1
        : 0;

    /// <summary>Weight of each part in the overall progress: by size when known.</summary>
    private static double[] Weights(List<Part> parts)
    {
        if (parts.All(part => part.Size is > 0))
        {
            var total = parts.Sum(part => (double)part.Size!.Value);
            return parts.Select(part => part.Size!.Value / total).ToArray();
        }
        return parts.Select(_ => 1.0 / parts.Count).ToArray();
    }

    // MARK: - Cover

    /// <summary>Thumbnails from the best one down; JPEG first (every engine decodes it).</summary>
    private static List<string> Covers(JsonElement info)
    {
        var list = new List<(string Url, double Preference, double Width)>();
        if (info.TryGetProperty("thumbnails", out var thumbnails) && thumbnails.ValueKind == JsonValueKind.Array)
        {
            foreach (var thumbnail in thumbnails.EnumerateArray())
            {
                var url = Text(thumbnail, "url");
                if (url == null || !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) continue;
                list.Add((url, Number(thumbnail, "preference") ?? 0, Number(thumbnail, "width") ?? 0));
            }
        }
        var ordered = list
            .OrderByDescending(item => item.Preference)
            .ThenByDescending(item => item.Width)
            .Select(item => item.Url)
            .ToList();
        var best = Text(info, "thumbnail");
        if (best != null && best.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) ordered.Insert(0, best);
        return ordered
            .Distinct()
            .OrderBy(url => url.Contains(".webp", StringComparison.OrdinalIgnoreCase) ? 1 : 0)
            .Take(3)
            .ToList();
    }

    private static async Task<string?> DownloadCoverAsync(List<string> urls, string folder, CancellationToken token)
    {
        foreach (var url in urls)
        {
            try
            {
                using var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token);
                if (!response.IsSuccessStatusCode) continue;
                var type = response.Content.Headers.ContentType?.MediaType ?? "";
                var extension = type switch
                {
                    "image/jpeg" => ".jpg",
                    "image/png" => ".png",
                    "image/webp" => ".webp",
                    _ => null,
                };
                if (extension == null) continue;
                var bytes = await response.Content.ReadAsByteArrayAsync(token);
                if (bytes.Length == 0 || bytes.Length > 10 * 1024 * 1024) continue;
                var path = Path.Combine(folder, "copertina" + extension);
                await File.WriteAllBytesAsync(path, bytes, token);
                return path;
            }
            catch (HttpRequestException)
            {
                // Try the next one: the cover is optional.
            }
            catch (TaskCanceledException) when (!token.IsCancellationRequested)
            {
                // Timed out: try the next one.
            }
        }
        return null;
    }

    // MARK: - Errors

    /// <summary>yt-dlp's last error, in words people can act on.</summary>
    private static string Describe(string errors)
    {
        var line = errors.Split('\n').Select(item => item.Trim()).LastOrDefault(item => item.StartsWith("ERROR:", StringComparison.Ordinal)) ?? "";
        bool Has(string text) => line.Contains(text, StringComparison.OrdinalIgnoreCase);

        if (line.Length == 0) return "Non riesco a leggere questo link. Riprova tra poco.";
        if (Has("Unsupported URL") || Has("is not a valid URL")) return "Questo link non è supportato.";
        if (Has("Private video") || Has("This video is private")) return "Il contenuto è privato.";
        if (Has("confirm your age") || Has("age-restricted") || Has("inappropriate for some users")) return "Il video è vietato ai minori: YouTube non lo fa scaricare senza accesso.";
        if (Has("not a bot")) return "YouTube chiede di confermare che non sei un bot: riprova più tardi o con un'altra rete.";
        if (Has("not available in your country") || Has("geo restrict") || Has("blocked it in your country")) return "Il contenuto non è disponibile nel tuo paese.";
        if (Has("members-only") || Has("Join this channel") || Has("Premium") || Has("purchase") || Has("rental")) return "Il contenuto è a pagamento o riservato agli abbonati.";
        if (Has("live event") || Has("Premieres in") || Has("is live") || Has("This live")) return "Le dirette non si possono scaricare: riprova quando sono finite.";
        if (Has("HTTP Error 429") || Has("Too Many Requests")) return "Il sito ha bloccato per un po' le richieste da questa rete: riprova più tardi.";
        if (Has("HTTP Error 403")) return "Il sito ha rifiutato il download (errore 403): riprova tra qualche minuto.";
        if (Has("getaddrinfo") || Has("timed out") || Has("Unable to connect") || Has("Connection refused") || Has("WinError 10060") || Has("Errno 11001") || Has("network is unreachable"))
        {
            return "Connessione non riuscita: controlla Internet e riprova.";
        }
        if (Has("Video unavailable") || Has("unavailable") || Has("has been removed") || Has("does not exist") || Has("404")) return "Il contenuto non è disponibile.";

        var detail = line["ERROR:".Length..].Trim();
        if (detail.StartsWith('[') && detail.Contains("] ", StringComparison.Ordinal)) detail = detail[(detail.IndexOf("] ", StringComparison.Ordinal) + 2)..];
        if (detail.Length > 220) detail = detail[..220] + "…";
        return $"Non riesco a scaricare questo link ({detail}).";
    }

    // MARK: - JSON helpers

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static double? Number(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetDouble() : null;

    private static bool Bool(JsonElement element, string name) =>
        element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;

    private static HttpClient CreateClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36");
        return client;
    }
}
