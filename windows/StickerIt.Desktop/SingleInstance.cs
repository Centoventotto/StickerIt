using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace StickerIt.Desktop;

/// <summary>One StickerIt per user: a second launch ("Apri con") passes its files to the first.</summary>
internal sealed class SingleInstance : IDisposable
{
    private readonly string id = "StickerIt.Desktop." + (WindowsIdentity.GetCurrent().User?.Value ?? Environment.UserName);
    private readonly Mutex mutex;

    public SingleInstance()
    {
        mutex = new Mutex(true, @"Local\" + id, out var created);
        IsFirst = created;
    }

    public bool IsFirst { get; }

    public void Forward(string[] args)
    {
        try
        {
            Native.AllowSetForegroundWindow(Native.ASFW_ANY);
            using var client = new NamedPipeClientStream(".", id, PipeDirection.Out, PipeOptions.CurrentUserOnly);
            client.Connect(3000);
            var paths = args.Where(File.Exists).Select(Path.GetFullPath).ToArray();
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(paths));
            client.Write(bytes, 0, bytes.Length);
        }
        catch (Exception)
        {
            // The first instance is closing: nothing to do.
        }
    }

    public void Listen(Action<string[]> onPaths)
    {
        var thread = new Thread(() =>
        {
            while (true)
            {
                try
                {
                    using var server = new NamedPipeServerStream(id, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.CurrentUserOnly);
                    server.WaitForConnection();
                    using var reader = new StreamReader(server, Encoding.UTF8);
                    var paths = JsonSerializer.Deserialize<string[]>(reader.ReadToEnd()) ?? [];
                    onPaths(paths);
                }
                catch (Exception)
                {
                    Thread.Sleep(250);
                }
            }
        })
        {
            IsBackground = true,
            Name = "StickerIt single instance",
        };
        thread.Start();
    }

    public void Dispose()
    {
        if (IsFirst) mutex.ReleaseMutex();
        mutex.Dispose();
    }
}
