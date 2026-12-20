namespace StickerIt.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        using var instance = new SingleInstance();
        if (!instance.IsFirst)
        {
            // StickerIt is already open: hand it the files and let it come to the front.
            instance.Forward(args);
            return;
        }

        ApplicationConfiguration.Initialize();
        Task.Run(AppPaths.RemoveOldFolders);
        var form = new MainForm(args);
        instance.Listen(form.OpenFromOtherInstance);
        Application.Run(form);
    }
}
