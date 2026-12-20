using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;

namespace StickerIt.Desktop;

/// <summary>
/// "Invia al telefono": a small web server on the local network, open while the dialog is. The QR
/// code leads to a page with "Apri in StickerIt" (stickerit://import?url=...), which the iPhone and
/// Android apps use to download the .stickerit file from this computer.
/// </summary>
internal sealed class PhoneShare : IDisposable
{
    private const int PreferredPort = 8787;
    private const int MaxConnections = 16;
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);

    private readonly object sync = new();

    // A phone needs two or three connections; anything else on the network gets no more than this.
    private readonly SemaphoreSlim connections = new(MaxConnections, MaxConnections);
    private TcpListener? listener;
    private CancellationTokenSource? stopping;
    private Shared? current;

    private sealed record Shared(string Token, byte[] Data, string FileName, string PackName, DateTimeOffset ExpiresAt);

    public object Start(byte[] data, string name)
    {
        if (data.Length == 0) throw new UserException("Il pacchetto è vuoto.");
        var address = Network.LanAddress()
            ?? throw new UserException("Questo computer non è collegato a una rete locale: collegalo al Wi-Fi o via cavo alla stessa rete del telefono.");

        lock (sync)
        {
            var port = Listen();
            var packName = string.IsNullOrWhiteSpace(name) ? "Pacchetto" : name.Trim();
            var shared = new Shared(NewToken(), data, AppPaths.SafeFileName(packName, "Pacchetto") + ".stickerit", packName, DateTimeOffset.UtcNow + Lifetime);
            current = shared;
            var page = $"http://{address}:{port}/{shared.Token}";
            return new
            {
                pageURL = page,
                downloadURL = $"{page}/{Uri.EscapeDataString(shared.FileName)}",
                expiresAt = shared.ExpiresAt.ToUnixTimeMilliseconds(),
            };
        }
    }

    public void Stop()
    {
        lock (sync)
        {
            current = null;
            stopping?.Cancel();
            stopping = null;
            listener?.Stop();
            listener = null;
        }
    }

    public void Dispose() => Stop();

    private int Listen()
    {
        if (listener != null) return ((IPEndPoint)listener.LocalEndpoint).Port;
        TcpListener started;
        try
        {
            started = new TcpListener(IPAddress.Any, PreferredPort);
            started.Start();
        }
        catch (SocketException)
        {
            // The port is taken (another StickerIt, another program): any free port works.
            started = new TcpListener(IPAddress.Any, 0);
            started.Start();
        }
        listener = started;
        stopping = new CancellationTokenSource();
        _ = AcceptAsync(started, stopping.Token);
        return ((IPEndPoint)started.LocalEndpoint).Port;
    }

    private async Task AcceptAsync(TcpListener server, CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await server.AcceptTcpClientAsync(token);
            }
            catch (Exception)
            {
                return;
            }
            if (!connections.Wait(0))
            {
                client.Dispose();
                continue;
            }
            _ = ServeAndReleaseAsync(client);
        }
    }

    private async Task ServeAndReleaseAsync(TcpClient client)
    {
        try
        {
            await ServeAsync(client);
        }
        finally
        {
            connections.Release();
        }
    }

    private async Task ServeAsync(TcpClient client)
    {
        using (client)
        {
            try
            {
                // The request must arrive quickly; sending the pack may take longer on a slow Wi-Fi.
                using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(5));
                using var requestTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                var stream = client.GetStream();
                var request = await ReadRequestLineAsync(stream, requestTimeout.Token);
                if (request == null) return;
                var (method, path) = request.Value;
                if (method != "GET" && method != "HEAD")
                {
                    await WriteAsync(stream, 405, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Metodo non consentito."), method, null, timeout.Token);
                    return;
                }

                Shared? shared;
                lock (sync) shared = current;
                if (shared == null || shared.ExpiresAt < DateTimeOffset.UtcNow)
                {
                    await WriteAsync(stream, 404, "text/html; charset=utf-8", Page(null, null), method, null, timeout.Token);
                    return;
                }

                var segments = path.Split('?')[0].Trim('/').Split('/', StringSplitOptions.RemoveEmptyEntries);
                if (segments.Length == 0 || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(segments[0]), Encoding.ASCII.GetBytes(shared.Token)))
                {
                    await WriteAsync(stream, 404, "text/html; charset=utf-8", Page(null, null), method, null, timeout.Token);
                    return;
                }

                var host = ((IPEndPoint)client.Client.LocalEndPoint!).Address.MapToIPv4();
                var port = ((IPEndPoint)client.Client.LocalEndPoint!).Port;
                var download = $"http://{host}:{port}/{shared.Token}/{Uri.EscapeDataString(shared.FileName)}";
                if (segments.Length == 1)
                {
                    await WriteAsync(stream, 200, "text/html; charset=utf-8", Page(shared, download), method, null, timeout.Token);
                }
                else
                {
                    var disposition = $"attachment; filename=\"pacchetto.stickerit\"; filename*=UTF-8''{Uri.EscapeDataString(shared.FileName)}";
                    await WriteAsync(stream, 200, "application/vnd.stickerit+json", shared.Data, method, disposition, timeout.Token);
                }
            }
            catch (Exception)
            {
                // The phone went away: nothing to do.
            }
        }
    }

    /// <summary>Reads the request up to the empty line; returns the method and the path.</summary>
    private static async Task<(string Method, string Path)?> ReadRequestLineAsync(NetworkStream stream, CancellationToken token)
    {
        var buffer = new byte[16 * 1024];
        var length = 0;
        while (length < buffer.Length)
        {
            var read = await stream.ReadAsync(buffer.AsMemory(length), token);
            if (read == 0) return null;
            length += read;
            var text = Encoding.ASCII.GetString(buffer, 0, length);
            if (!text.Contains("\r\n\r\n", StringComparison.Ordinal)) continue;
            var parts = text[..text.IndexOf("\r\n", StringComparison.Ordinal)].Split(' ');
            return parts.Length >= 2 ? (parts[0], Uri.UnescapeDataString(parts[1])) : null;
        }
        return null;
    }

    private static async Task WriteAsync(NetworkStream stream, int status, string type, byte[] body, string method, string? disposition, CancellationToken token)
    {
        var reason = status switch
        {
            200 => "OK",
            404 => "Not Found",
            _ => "Method Not Allowed",
        };
        var header = new StringBuilder()
            .Append($"HTTP/1.1 {status} {reason}\r\n")
            .Append($"Content-Type: {type}\r\n")
            .Append($"Content-Length: {body.Length}\r\n")
            .Append("Cache-Control: no-store\r\n")
            .Append("X-Content-Type-Options: nosniff\r\n")
            .Append("Referrer-Policy: no-referrer\r\n")
            .Append("Connection: close\r\n");
        if (disposition != null) header.Append($"Content-Disposition: {disposition}\r\n");
        if (type.StartsWith("text/html", StringComparison.Ordinal))
        {
            header.Append("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\r\n");
        }
        header.Append("\r\n");
        await stream.WriteAsync(Encoding.ASCII.GetBytes(header.ToString()), token);
        if (method != "HEAD") await stream.WriteAsync(body, token);
        await stream.FlushAsync(token);
    }

    private static string NewToken()
    {
        const string alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
        return string.Create(16, 0, (span, _) =>
        {
            for (var index = 0; index < span.Length; index++) span[index] = alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)];
        });
    }

    // MARK: - The page on the phone

    private const string Logo =
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\" width=\"64\" height=\"64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" rx=\"15\" fill=\"#F04E37\"/>" +
        "<path d=\"M15 19a4 4 0 0 1 4-4h26a4 4 0 0 1 4 4v15L34 49H19a4 4 0 0 1-4-4Z\" fill=\"#fff\"/><path d=\"M49 34 34 49V38a4 4 0 0 1 4-4Z\" fill=\"#FBD3CC\"/>" +
        "<rect x=\"20.4\" y=\"27\" width=\"3.2\" height=\"6\" rx=\"1.6\" fill=\"#F04E37\"/><rect x=\"25.4\" y=\"23\" width=\"3.2\" height=\"14\" rx=\"1.6\" fill=\"#F04E37\"/>" +
        "<rect x=\"30.4\" y=\"21\" width=\"3.2\" height=\"18\" rx=\"1.6\" fill=\"#F04E37\"/><rect x=\"35.4\" y=\"25\" width=\"3.2\" height=\"10\" rx=\"1.6\" fill=\"#F04E37\"/>" +
        "<rect x=\"40.4\" y=\"27.5\" width=\"3.2\" height=\"5\" rx=\"1.6\" fill=\"#F04E37\"/></svg>";

    private static byte[] Page(Shared? shared, string? download)
    {
        string body;
        if (shared == null || download == null)
        {
            body = $"""
                {Logo}
                <h1>Link scaduto</h1>
                <p>Questo pacchetto non è più disponibile. Sul computer apri di nuovo <b>Invia al telefono</b> e inquadra il nuovo codice.</p>
                """;
        }
        else
        {
            var open = "stickerit://import?url=" + Uri.EscapeDataString(download);
            var name = WebUtility.HtmlEncode(shared.PackName);
            var size = shared.Data.Length >= 1024 * 1024 ? $"{shared.Data.Length / 1024.0 / 1024.0:0.0} MB" : $"{Math.Max(1, shared.Data.Length / 1024)} KB";
            body = $"""
                {Logo}
                <h1>{name}</h1>
                <p class="meta">Pacchetto StickerIt · {size}</p>
                <a class="primary" href="{WebUtility.HtmlEncode(open)}">Apri in StickerIt</a>
                <a class="secondary" href="{WebUtility.HtmlEncode(download)}" download>Scarica il file</a>
                <ol>
                  <li>Tocca <b>Apri in StickerIt</b>: l'app importa il pacchetto.</li>
                  <li>Nell'app tocca <b>Aggiungi a WhatsApp</b>.</li>
                </ol>
                <p class="note">Serve l'app StickerIt per iPhone o Android. Il link funziona solo sulla stessa rete Wi-Fi del computer e finché la finestra sul computer è aperta.</p>
                """;
        }
        var html = $$"""
            <!doctype html>
            <html lang="it">
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
            <meta name="color-scheme" content="light dark">
            <meta name="robots" content="noindex">
            <title>StickerIt</title>
            <style>
            :root { color-scheme: light dark; --text: #1a1a1a; --muted: #6b6b6b; --line: #e6e6e3; --bg: #f5f5f3; --card: #ffffff; --accent: #F04E37; }
            @media (prefers-color-scheme: dark) { :root { --text: #f2f2f2; --muted: #a3a3a3; --line: #2e2e2e; --bg: #161616; --card: #1c1c1c; } }
            * { box-sizing: border-box; }
            body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text);
                   font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
            main { width: 100%; max-width: 420px; background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 28px 24px; text-align: center; }
            svg { display: block; margin: 0 auto 16px; border-radius: 15px; }
            h1 { font-size: 22px; line-height: 1.25; margin: 0 0 4px; overflow-wrap: anywhere; }
            p { margin: 0 0 16px; color: var(--muted); }
            .meta { font-size: 14px; margin-bottom: 22px; }
            a.primary, a.secondary { display: block; padding: 14px 16px; border-radius: 12px; font-weight: 600; text-decoration: none; margin-bottom: 10px; }
            a.primary { background: var(--accent); color: #fff; }
            a.secondary { border: 1px solid var(--line); color: var(--text); }
            ol { text-align: left; margin: 18px 0 14px; padding-left: 22px; }
            li { margin-bottom: 6px; }
            .note { font-size: 13px; margin: 0; }
            </style>
            </head>
            <body><main>
            {{body}}
            </main></body>
            </html>
            """;
        return Encoding.UTF8.GetBytes(html);
    }
}

internal static class Network
{
    private static readonly string[] VirtualAdapters =
    [
        "virtual", "vmware", "hyper-v", "vethernet", "virtualbox", "wsl", "docker", "tap-", "vpn", "wireguard",
        "tailscale", "zerotier", "hamachi", "bluetooth", "npcap", "loopback", "pseudo",
    ];

    /// <summary>The IPv4 address the phone can reach: a private address on a real adapter with a gateway.</summary>
    public static IPAddress? LanAddress()
    {
        IPAddress? best = null;
        var bestScore = int.MinValue;
        NetworkInterface[] adapters;
        try
        {
            adapters = NetworkInterface.GetAllNetworkInterfaces();
        }
        catch (NetworkInformationException)
        {
            return null;
        }

        foreach (var adapter in adapters)
        {
            if (adapter.OperationalStatus != OperationalStatus.Up) continue;
            if (adapter.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
            var description = (adapter.Description + " " + adapter.Name).ToLowerInvariant();
            var isVirtual = VirtualAdapters.Any(description.Contains);
            var properties = adapter.GetIPProperties();
            var hasGateway = properties.GatewayAddresses.Any(gateway =>
                gateway.Address.AddressFamily == AddressFamily.InterNetwork && !gateway.Address.Equals(IPAddress.Any));
            foreach (var unicast in properties.UnicastAddresses)
            {
                var address = unicast.Address;
                if (address.AddressFamily != AddressFamily.InterNetwork || !IsPrivate(address)) continue;
                var score = (hasGateway ? 100 : 0) + (isVirtual ? -200 : 0) + adapter.NetworkInterfaceType switch
                {
                    NetworkInterfaceType.Wireless80211 => 10,
                    NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet or NetworkInterfaceType.FastEthernetT => 8,
                    _ => 0,
                };
                if (score > bestScore)
                {
                    best = address;
                    bestScore = score;
                }
            }
        }
        return best;
    }

    private static bool IsPrivate(IPAddress address)
    {
        var bytes = address.GetAddressBytes();
        return bytes[0] == 10
            || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31)
            || (bytes[0] == 192 && bytes[1] == 168);
    }
}
