using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CitadelTV.Shell;

internal sealed class UiOverlayForm : Form
{
    private readonly HostForm _host;
    private readonly MpvController _mpv;
    private readonly string _thumbServerUrl;
    private readonly string _startUrl;
    private readonly WebView2 _webView;
    private readonly JsonSerializerOptions _jsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public UiOverlayForm(HostForm host, MpvController mpv, string thumbServerUrl, string startUrl)
    {
        _host = host;
        _mpv = mpv;
        _thumbServerUrl = thumbServerUrl;
        _startUrl = startUrl;

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.Black;
        DoubleBuffered = true;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
        };
        Controls.Add(_webView);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ExtendGlassFrame();
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        ExtendGlassFrame();
        _ = InitializeWebViewAsync();
    }

    private void ExtendGlassFrame()
    {
        var margins = new Win32Native.MARGINS
        {
            cxLeftWidth = -1,
            cxRightWidth = -1,
            cyTopHeight = -1,
            cyBottomHeight = -1,
        };
        Win32Native.DwmExtendFrameIntoClientArea(Handle, ref margins);
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        e.Graphics.Clear(Color.Transparent);
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Citadel TV",
                "WebView2");
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await _webView.EnsureCoreWebView2Async(env);

            _webView.DefaultBackgroundColor = Color.Transparent;

            var settings = _webView.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = true;
            settings.AreDevToolsEnabled = true;
            settings.IsStatusBarEnabled = false;
            settings.IsZoomControlEnabled = false;

            _webView.CoreWebView2.WebMessageReceived += OnWebMessageReceived;

            await _webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(BuildBridgeScript());
            _webView.CoreWebView2.Navigate(_startUrl);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"WebView2 initialization failed: {ex.Message}",
                "Citadel TV",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private string BuildBridgeScript()
    {
        string thumbLiteral = JsonSerializer.Serialize(_thumbServerUrl);
        string mpvAvailLiteral = _mpv.IsBinaryAvailable ? "true" : "false";

        return $$"""
(() => {
  if (window.__CITADEL_DESKTOP__ && window.__CITADEL_DESKTOP__.embeddedMpv) return;
  const pending = new Map();
  let seq = 1;

  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== 'number') return;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(String(msg.error)));
      } else {
        entry.resolve(msg.result);
      }
    });
  }

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      if (!window.chrome || !window.chrome.webview) {
        reject(new Error('WebView2 bridge unavailable'));
        return;
      }
      const id = seq++;
      pending.set(id, { resolve, reject });
      window.chrome.webview.postMessage({ id, method, params: params || {} });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          resolve({ ok: false, error: 'RPC timeout' });
        }
      }, 8000);
    });
  }

  window.__CITADEL_DESKTOP__ = {
    platform: 'win32',
    version: '2.0.0',
    embeddedMpv: true,
    transmuxUrl: {{thumbLiteral}},
    window: {
      toggleFullscreen: () => rpc('window.toggleFullscreen'),
      isFullscreen: () => rpc('window.isFullscreen'),
    },
    mpv: {
      available: {{mpvAvailLiteral}},
      embedded: true,
      play: (opts) => rpc('mpv.play', opts),
      pause: () => rpc('mpv.pause'),
      resume: () => rpc('mpv.resume'),
      seek: (sec) => rpc('mpv.seek', { sec }),
      setVolume: (volume) => rpc('mpv.setVolume', { volume }),
      setMuted: (muted) => rpc('mpv.setMuted', { muted }),
      setSpeed: (speed) => rpc('mpv.setSpeed', { speed }),
      setAspectMode: (mode) => rpc('mpv.setAspectMode', { mode }),
      setAudioTrack: (id) => rpc('mpv.setAudioTrack', { id }),
      setSubtitleTrack: (id) => rpc('mpv.setSubtitleTrack', { id }),
      addExternalSubtitle: (url) => rpc('mpv.addExternalSubtitle', { url }),
      setSubtitleDelay: (sec) => rpc('mpv.setSubtitleDelay', { sec }),
      getStatus: () => rpc('mpv.getStatus'),
      captureFrame: () => rpc('mpv.captureFrame'),
      stop: () => rpc('mpv.stop'),
    },
  };
})();
""";
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        _ = HandleWebMessageAsync(e.WebMessageAsJson);
    }

    private async Task HandleWebMessageAsync(string rawJson)
    {
        int reqId = 0;
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            var root = doc.RootElement;
            reqId = root.TryGetProperty("id", out var idProp) ? idProp.GetInt32() : 0;
            string method = root.TryGetProperty("method", out var mProp) ? mProp.GetString() ?? "" : "";
            var p = root.TryGetProperty("params", out var pProp) && pProp.ValueKind == JsonValueKind.Object
                ? pProp.Clone()
                : default;

            object result = await DispatchRpcAsync(method, p);
            SendReply(reqId, result, null);
        }
        catch (Exception ex)
        {
            if (reqId > 0)
            {
                SendReply(reqId, null, ex.Message);
            }
        }
    }

    private async Task<object> DispatchRpcAsync(string method, JsonElement p)
    {
        switch (method)
        {
            case "window.toggleFullscreen":
            {
                var tcs = new TaskCompletionSource<bool>();
                _host.BeginInvoke(() => tcs.TrySetResult(_host.ToggleFullscreen()));
                bool fs = await tcs.Task;
                return new { fullscreen = fs };
            }
            case "window.isFullscreen":
            {
                var tcs = new TaskCompletionSource<bool>();
                _host.BeginInvoke(() => tcs.TrySetResult(_host.IsFullscreen));
                return await tcs.Task;
            }
            case "mpv.play":
            {
                string url = GetString(p, "url") ?? "";
                string? title = GetString(p, "title");
                double? startSec = GetDouble(p, "startSec");
                string? audioLang = GetString(p, "audioLang");
                double? volume = GetDouble(p, "volume");
                bool? muted = GetBool(p, "muted");
                double? speed = GetDouble(p, "speed");
                string? aspectMode = GetString(p, "aspectMode");
                return await _mpv.PlayAsync(url, title, startSec, audioLang, volume, muted, speed, aspectMode);
            }
            case "mpv.pause":
                return await _mpv.PauseAsync();
            case "mpv.resume":
                return await _mpv.ResumeAsync();
            case "mpv.seek":
                return await _mpv.SeekAsync(GetDouble(p, "sec") ?? 0);
            case "mpv.setVolume":
                return await _mpv.SetVolumeAsync(GetDouble(p, "volume") ?? 1.0);
            case "mpv.setMuted":
                return await _mpv.SetMutedAsync(GetBool(p, "muted") ?? false);
            case "mpv.setSpeed":
                return await _mpv.SetSpeedAsync(GetDouble(p, "speed") ?? 1.0);
            case "mpv.setAspectMode":
                return await _mpv.SetAspectModeAsync(GetString(p, "mode") ?? "contain");
            case "mpv.setAudioTrack":
                return await _mpv.SetAudioTrackAsync(GetString(p, "id") ?? "auto");
            case "mpv.setSubtitleTrack":
                return await _mpv.SetSubtitleTrackAsync(GetString(p, "id") ?? "no");
            case "mpv.addExternalSubtitle":
                return await _mpv.AddExternalSubtitleAsync(GetString(p, "url") ?? "");
            case "mpv.setSubtitleDelay":
                return await _mpv.SetSubtitleDelayAsync(GetDouble(p, "sec") ?? 0);
            case "mpv.getStatus":
                return await _mpv.GetStatusAsync();
            case "mpv.captureFrame":
                return await _mpv.CaptureFrameAsync();
            case "mpv.stop":
                return await _mpv.StopAsync();
            default:
                return new { ok = false, error = $"Unknown method: {method}" };
        }
    }

    private void SendReply(int id, object? result, string? error)
    {
        if (IsDisposed || _webView.IsDisposed) return;
        string json = JsonSerializer.Serialize(new { id, result, error }, _jsonOpts);
        try
        {
            BeginInvoke(() =>
            {
                if (!IsDisposed && !_webView.IsDisposed && _webView.CoreWebView2 != null)
                {
                    _webView.CoreWebView2.PostWebMessageAsJson(json);
                }
            });
        }
        catch
        {
            // Ignore during window teardown
        }
    }

    private static string? GetString(JsonElement obj, string prop)
    {
        if (obj.ValueKind != JsonValueKind.Object) return null;
        if (obj.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String)
        {
            return val.GetString();
        }
        return null;
    }

    private static double? GetDouble(JsonElement obj, string prop)
    {
        if (obj.ValueKind != JsonValueKind.Object) return null;
        if (obj.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.Number && val.TryGetDouble(out double d))
        {
            return d;
        }
        return null;
    }

    private static bool? GetBool(JsonElement obj, string prop)
    {
        if (obj.ValueKind != JsonValueKind.Object) return null;
        if (obj.TryGetProperty(prop, out var val))
        {
            if (val.ValueKind == JsonValueKind.True) return true;
            if (val.ValueKind == JsonValueKind.False) return false;
        }
        return null;
    }
}
