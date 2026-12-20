using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace StickerIt.Desktop;

/// <summary>
/// The window: the StickerIt web app in WebView2, served from https://app.stickerit by
/// <see cref="AppServer"/>, which also answers the page's /api/... requests.
/// </summary>
internal sealed class MainForm : Form
{
    private readonly WebView2 webView = new() { Dock = DockStyle.Fill };
    private readonly WindowSettings settings = WindowSettings.Load();
    private readonly AppServer server;

    public MainForm(string[] args)
    {
        Text = "StickerIt";
        Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath ?? Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = LogicalToDeviceUnits(new Size(860, 600));
        StartPosition = FormStartPosition.Manual;
        PlaceWindow();

        var background = WindowSettings.ParseColor(settings.Bottom, Color.White);
        BackColor = background;
        webView.DefaultBackgroundColor = background;
        Controls.Add(webView);

        server = new AppServer(this);
        server.QueueIncoming(args.Where(File.Exists).Select(Path.GetFullPath));

        Load += async (_, _) => await InitializeWebViewAsync();
        HandleCreated += (_, _) => ApplyTitleBar();
        FormClosing += (_, _) => SaveBounds();
        FormClosed += (_, _) => server.Dispose();
    }

    public WindowSettings Settings => settings;

    public CoreWebView2? Core => webView.CoreWebView2;

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var options = new CoreWebView2EnvironmentOptions();
            // For automated tests: STICKERIT_DEVTOOLS_PORT=9333 opens the DevTools protocol on that port.
            if (int.TryParse(Environment.GetEnvironmentVariable("STICKERIT_DEVTOOLS_PORT"), out var port))
            {
                options.AdditionalBrowserArguments = $"--remote-debugging-port={port}";
            }
            var environment = await CoreWebView2Environment.CreateAsync(null, AppPaths.Sub("WebView2"), options);
            await webView.EnsureCoreWebView2Async(environment);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            var answer = MessageBox.Show(
                this,
                "StickerIt ha bisogno di Microsoft Edge WebView2, che su questo computer manca.\n\nVuoi aprire la pagina da cui scaricarlo?",
                "StickerIt",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning);
            if (answer == DialogResult.Yes) OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/");
            Close();
            return;
        }

        var core = webView.CoreWebView2;
        var webSettings = core.Settings;
        webSettings.AreDevToolsEnabled = Debugger.IsAttached || Environment.GetEnvironmentVariable("STICKERIT_DEVTOOLS_PORT") != null;
        webSettings.IsStatusBarEnabled = false;
        webSettings.IsZoomControlEnabled = false;
        webSettings.IsPinchZoomEnabled = false;
        webSettings.IsSwipeNavigationEnabled = false;
        webSettings.AreBrowserAcceleratorKeysEnabled = false;
        webSettings.IsGeneralAutofillEnabled = false;
        webSettings.IsPasswordAutosaveEnabled = false;
        webSettings.AreDefaultScriptDialogsEnabled = true;

        core.AddWebResourceRequestedFilter($"https://{AppServer.Host}/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += server.OnWebResourceRequested;

        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        };
        core.NavigationStarting += (_, e) =>
        {
            if (AppServer.IsAppUrl(e.Uri)) return;
            e.Cancel = true;
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) && uri.IsFile)
            {
                // A file dropped on the window: open it in StickerIt instead of leaving the app.
                server.DeliverIncoming([uri.LocalPath]);
            }
            else
            {
                OpenExternal(e.Uri);
            }
        };
        // Frames inside the page may show only the app itself (the page has none; defence in depth).
        core.FrameNavigationStarting += (_, e) =>
        {
            if (!AppServer.IsAppUrl(e.Uri)) e.Cancel = true;
        };
        core.ContextMenuRequested += (_, e) =>
        {
            // Copy and paste where they make sense; no "Back", "Reload" or "Save as" elsewhere.
            if (!e.ContextMenuTarget.IsEditable && !e.ContextMenuTarget.HasSelection) e.Handled = true;
        };
        core.ProcessFailed += (_, e) =>
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                MessageBox.Show(this, "Il motore della finestra si è chiuso. StickerIt si riapre.", "StickerIt", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                Application.Restart();
                Environment.Exit(0);
            }
            else if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
            {
                server.PageReloading();
                core.Reload();
            }
        };

        core.Navigate($"https://{AppServer.Host}/index.html");
    }

    // MARK: - Theme

    public void ApplyTheme(bool dark, string top, string bottom)
    {
        settings.Dark = dark;
        settings.Top = top;
        settings.Bottom = bottom;
        var background = WindowSettings.ParseColor(bottom, dark ? Color.FromArgb(0x1c, 0x1c, 0x1c) : Color.White);
        BackColor = background;
        webView.DefaultBackgroundColor = background;
        ApplyTitleBar();
    }

    private void ApplyTitleBar()
    {
        if (!IsHandleCreated) return;
        var caption = WindowSettings.ParseColor(settings.Top, settings.Dark ? Color.FromArgb(0x16, 0x16, 0x16) : Color.FromArgb(0xf5, 0xf5, 0xf3));
        var text = settings.Dark ? Color.FromArgb(0xf2, 0xf2, 0xf2) : Color.FromArgb(0x1a, 0x1a, 0x1a);
        Native.StyleTitleBar(Handle, settings.Dark, caption, text);
    }

    // MARK: - Files from a second launch

    public void OpenFromOtherInstance(string[] paths)
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            BeginInvoke(() =>
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Activate();
                BringToFront();
                server.DeliverIncoming(paths);
            });
        }
        catch (InvalidOperationException)
        {
            // The window is closing.
        }
    }

    // MARK: - Window position

    private void PlaceWindow()
    {
        var size = settings.Width > 0 && settings.Height > 0
            ? new Size(settings.Width, settings.Height)
            : LogicalToDeviceUnits(new Size(1280, 820));
        var bounds = new Rectangle(new Point(settings.X, settings.Y), size);
        var visible = Screen.AllScreens.Any(screen => screen.WorkingArea.IntersectsWith(bounds));
        if (settings.Width <= 0 || !visible)
        {
            var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1366, 768);
            size = new Size(Math.Min(size.Width, area.Width), Math.Min(size.Height, area.Height));
            bounds = new Rectangle(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height);
        }
        Bounds = bounds;
        if (settings.Maximized) WindowState = FormWindowState.Maximized;
    }

    private void SaveBounds()
    {
        var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        settings.X = bounds.X;
        settings.Y = bounds.Y;
        settings.Width = bounds.Width;
        settings.Height = bounds.Height;
        settings.Maximized = WindowState == FormWindowState.Maximized;
        settings.Save();
    }

    // MARK: - Helpers

    public static void OpenExternal(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return;
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeMailto) return;
        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        }
        catch (Exception)
        {
            // No browser: nothing sensible to do.
        }
    }
}
