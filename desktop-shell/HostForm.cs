namespace CitadelTV.Shell;

internal sealed class HostForm : Form
{
    private readonly Panel _mpvPanel;
    private readonly MpvController _mpv;
    private readonly ThumbServer _thumbServer;
    private readonly string _startUrl;

    private UiOverlayForm? _overlay;
    private bool _overlayShown;
    private bool _closingAll;

    private FormBorderStyle _savedBorderStyle = FormBorderStyle.Sizable;
    private FormWindowState _savedWindowState = FormWindowState.Normal;
    private Rectangle _savedBounds;

    public bool IsFullscreen { get; private set; }

    public HostForm(string startUrl)
    {
        _startUrl = startUrl;
        _mpv = new MpvController();
        _thumbServer = new ThumbServer();
        _thumbServer.Start();

        Text = "Citadel TV";
        ClientSize = new Size(1440, 900);
        MinimumSize = new Size(960, 600);
        BackColor = Color.FromArgb(9, 9, 11);
        StartPosition = FormStartPosition.CenterScreen;
        try
        {
            Icon? exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (exeIcon != null) Icon = exeIcon;
        }
        catch
        {
            // Ignore icon load failure
        }

        _mpvPanel = new Panel
        {
            Dock = DockStyle.Fill,
            BackColor = Color.Black,
        };
        Controls.Add(_mpvPanel);

        LocationChanged += (_, _) => SyncOverlayBounds();
        SizeChanged += (_, _) => SyncOverlayVisibilityAndBounds();
        Resize += (_, _) => SyncOverlayVisibilityAndBounds();
        Activated += (_, _) => SyncOverlayBounds();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int useDark = 1;
        Win32Native.DwmSetWindowAttribute(
            Handle,
            Win32Native.DWMWA_USE_IMMERSIVE_DARK_MODE,
            ref useDark,
            sizeof(int));
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (_overlayShown) return;
        _overlayShown = true;

        try
        {
            await _mpv.StartEmbeddedAsync(_mpvPanel.Handle);
        }
        catch
        {
            // MpvController will retry cleanly on PlayAsync if binary missing/slow
        }

        _overlay = new UiOverlayForm(this, _mpv, _thumbServer.Url, _startUrl);
        _overlay.FormClosed += (_, _) =>
        {
            if (!_closingAll) Close();
        };
        _overlay.Show(this);
        SyncOverlayBounds();
    }

    protected override void WndProc(ref Message m)
    {
        base.WndProc(ref m);
        if (m.Msg == Win32Native.WM_WINDOWPOSCHANGED ||
            m.Msg == Win32Native.WM_MOVING ||
            m.Msg == Win32Native.WM_SIZING)
        {
            SyncOverlayBounds();
        }
    }

    private void SyncOverlayVisibilityAndBounds()
    {
        if (_overlay == null || _overlay.IsDisposed) return;

        if (WindowState == FormWindowState.Minimized)
        {
            if (_overlay.Visible) _overlay.Hide();
            return;
        }

        if (!_overlay.Visible)
        {
            _overlay.Show(this);
        }
        SyncOverlayBounds();
    }

    public void SyncOverlayBounds()
    {
        if (_overlay == null || _overlay.IsDisposed || !IsHandleCreated || !_overlay.IsHandleCreated)
        {
            return;
        }
        if (WindowState == FormWindowState.Minimized) return;

        Point screenOrigin = PointToScreen(Point.Empty);
        Size client = ClientSize;
        if (client.Width <= 0 || client.Height <= 0) return;

        Win32Native.SetWindowPos(
            _overlay.Handle,
            IntPtr.Zero,
            screenOrigin.X,
            screenOrigin.Y,
            client.Width,
            client.Height,
            Win32Native.SWP_NOZORDER | Win32Native.SWP_NOACTIVATE);
    }

    public bool ToggleFullscreen()
    {
        if (!IsFullscreen)
        {
            _savedBorderStyle = FormBorderStyle;
            _savedWindowState = WindowState;
            _savedBounds = Bounds;

            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromControl(this).Bounds;
            IsFullscreen = true;
        }
        else
        {
            FormBorderStyle = _savedBorderStyle;
            WindowState = _savedWindowState == FormWindowState.Minimized ? FormWindowState.Normal : _savedWindowState;
            if (_savedBounds.Width > 0 && _savedBounds.Height > 0 && WindowState == FormWindowState.Normal)
            {
                Bounds = _savedBounds;
            }
            IsFullscreen = false;
        }

        SyncOverlayBounds();
        return IsFullscreen;
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        _closingAll = true;
        base.OnFormClosing(e);
        if (_overlay != null && !_overlay.IsDisposed)
        {
            _overlay.Close();
            _overlay.Dispose();
        }
        _mpv.Dispose();
        _thumbServer.Dispose();
    }
}
