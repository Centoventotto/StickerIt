using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace StickerIt.Desktop;

/// <summary>
/// yt-dlp (reads YouTube and many other sites) and Deno (the JavaScript runtime yt-dlp needs for
/// YouTube), downloaded from their official GitHub releases on first use and checked against the
/// SHA-256 sums published with each release. yt-dlp is kept up to date: YouTube changes often.
/// </summary>
internal sealed partial class LinkTools
{
    private const string DenoAsset = "deno-x86_64-pc-windows-msvc.zip";
    private static readonly TimeSpan UpdateInterval = TimeSpan.FromDays(1);

    private static readonly HttpClient Http = CreateClient(true);
    private static readonly HttpClient NoRedirect = CreateClient(false);

    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly string folder = AppPaths.Sub("tools");

    public string YtDlp => Path.Combine(folder, "yt-dlp.exe");

    public string Deno => Path.Combine(folder, "deno.exe");

    public string Cache => Path.Combine(folder, "cache");

    private string VersionFile => Path.Combine(folder, "yt-dlp.version");

    /// <summary>Installs what is missing and updates yt-dlp once a day.</summary>
    public async Task EnsureAsync(Action<string, double?> report, CancellationToken token)
    {
        await gate.WaitAsync(token);
        try
        {
            if (!File.Exists(YtDlp))
            {
                report("Preparo i link (solo la prima volta): scarico yt-dlp…", null);
                var tag = await LatestTagAsync("yt-dlp/yt-dlp", token);
                await InstallYtDlpAsync(tag, progress => report("Preparo i link (solo la prima volta): scarico yt-dlp…", progress), token);
            }
            else if (DateTime.UtcNow - File.GetLastWriteTimeUtc(VersionFile) > UpdateInterval)
            {
                try
                {
                    report("Controllo gli aggiornamenti di yt-dlp…", null);
                    var tag = await LatestTagAsync("yt-dlp/yt-dlp", token);
                    var current = File.Exists(VersionFile) ? (await File.ReadAllTextAsync(VersionFile, token)).Trim() : "";
                    if (tag != current)
                    {
                        await InstallYtDlpAsync(tag, progress => report("Aggiorno yt-dlp…", progress), token);
                    }
                    else
                    {
                        File.SetLastWriteTimeUtc(VersionFile, DateTime.UtcNow);
                    }
                }
                catch (Exception) when (!token.IsCancellationRequested)
                {
                    // GitHub unreachable or yt-dlp busy in another download: keep the current version.
                }
            }

            if (!File.Exists(Deno))
            {
                report("Preparo i link (solo la prima volta): scarico Deno…", null);
                var tag = await LatestTagAsync("denoland/deno", token);
                await InstallDenoAsync(tag, progress => report("Preparo i link (solo la prima volta): scarico Deno…", progress), token);
            }
        }
        catch (HttpRequestException)
        {
            throw new UserException("Non riesco a scaricare gli strumenti per i link da GitHub: controlla Internet e riprova.");
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task InstallYtDlpAsync(string tag, Action<double?> report, CancellationToken token)
    {
        var release = $"https://github.com/yt-dlp/yt-dlp/releases/download/{tag}/";
        var sums = DecodeText(await Http.GetByteArrayAsync(release + "SHA2-256SUMS", token));
        var expected = SumsLine().Matches(sums)
            .Where(match => match.Groups[2].Value.Trim() == "yt-dlp.exe")
            .Select(match => match.Groups[1].Value)
            .FirstOrDefault() ?? throw new UserException("La versione di yt-dlp su GitHub non ha la somma di controllo: riprova più tardi.");

        var temporary = YtDlp + ".download";
        await DownloadAsync(release + "yt-dlp.exe", temporary, expected, report, token);
        File.Move(temporary, YtDlp, true);
        await File.WriteAllTextAsync(VersionFile, tag, token);
    }

    private async Task InstallDenoAsync(string tag, Action<double?> report, CancellationToken token)
    {
        var release = $"https://github.com/denoland/deno/releases/download/{tag}/";
        var sum = DecodeText(await Http.GetByteArrayAsync(release + DenoAsset + ".sha256sum", token));
        var expected = Sha256().Match(sum).Value;
        if (expected.Length == 0) throw new UserException("La versione di Deno su GitHub non ha la somma di controllo: riprova più tardi.");

        var archive = Path.Combine(folder, "deno.zip.download");
        try
        {
            await DownloadAsync(release + DenoAsset, archive, expected, report, token);
            var temporary = Deno + ".download";
            using (var zip = ZipFile.OpenRead(archive))
            {
                var entry = zip.GetEntry("deno.exe") ?? throw new UserException("L'archivio di Deno non contiene deno.exe.");
                entry.ExtractToFile(temporary, true);
            }
            File.Move(temporary, Deno, true);
        }
        finally
        {
            File.Delete(archive);
        }
    }

    /// <summary>The tag of the latest release, from the redirect of /releases/latest (no API limits).</summary>
    private static async Task<string> LatestTagAsync(string repository, CancellationToken token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"https://github.com/{repository}/releases/latest");
        using var response = await NoRedirect.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
        var location = response.Headers.Location ?? throw new HttpRequestException($"GitHub: {(int)response.StatusCode}");
        if (!location.IsAbsoluteUri) location = new Uri(request.RequestUri!, location);
        var tag = Uri.UnescapeDataString(location.AbsolutePath.TrimEnd('/').Split('/')[^1]);
        if (!ValidTag().IsMatch(tag)) throw new HttpRequestException("GitHub: unexpected release address");
        return tag;
    }

    private static async Task DownloadAsync(string url, string path, string expectedHash, Action<double?> report, CancellationToken token)
    {
        using var response = await Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token);
        response.EnsureSuccessStatusCode();
        var total = response.Content.Headers.ContentLength;
        string actual;
        await using (var input = await response.Content.ReadAsStreamAsync(token))
        await using (var output = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[128 * 1024];
            long done = 0;
            int read;
            while ((read = await input.ReadAsync(buffer, token)) > 0)
            {
                hash.AppendData(buffer, 0, read);
                await output.WriteAsync(buffer.AsMemory(0, read), token);
                done += read;
                report(total > 0 ? Math.Min(1, (double)done / total.Value) : null);
            }
            actual = Convert.ToHexString(hash.GetHashAndReset());
        }

        if (!actual.Equals(expectedHash, StringComparison.OrdinalIgnoreCase))
        {
            File.Delete(path);
            throw new UserException("Il file scaricato da GitHub non corrisponde a quello pubblicato: riprova più tardi.");
        }
    }

    /// <summary>Checksum files may be UTF-8 or UTF-16 (written by PowerShell).</summary>
    private static string DecodeText(byte[] bytes)
    {
        if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE) return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
        if (bytes.Length >= 2 && bytes[1] == 0 && bytes[0] != 0) return Encoding.Unicode.GetString(bytes);
        return Encoding.UTF8.GetString(bytes);
    }

    private static HttpClient CreateClient(bool redirects)
    {
        var handler = new SocketsHttpHandler
        {
            AllowAutoRedirect = redirects,
            AutomaticDecompression = DecompressionMethods.All,
            ConnectTimeout = TimeSpan.FromSeconds(20),
        };
        var client = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(10) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("StickerIt-Desktop/1.0");
        return client;
    }

    [GeneratedRegex(@"^([0-9a-fA-F]{64})\s+\*?(.+)$", RegexOptions.Multiline)]
    private static partial Regex SumsLine();

    [GeneratedRegex(@"\b[0-9a-fA-F]{64}\b")]
    private static partial Regex Sha256();

    [GeneratedRegex(@"^[A-Za-z0-9._-]{1,64}$")]
    private static partial Regex ValidTag();
}
