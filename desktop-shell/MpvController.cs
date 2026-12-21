using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;

namespace CitadelTV.Shell;

internal sealed class MpvTrackInfo
{
    public string id { get; set; } = string.Empty;
    public string label { get; set; } = string.Empty;
    public string? lang { get; set; }
    public string? codec { get; set; }
    public bool selected { get; set; }
}

internal sealed class MpvStatusResult
{
    public bool active { get; set; }
    public bool paused { get; set; }
    public double positionSec { get; set; }
    public double durationSec { get; set; }
    public bool buffering { get; set; }
    public double volume { get; set; } = 1.0;
    public bool muted { get; set; }
    public List<MpvTrackInfo> audioTracks { get; set; } = new();
    public List<MpvTrackInfo> subtitleTracks { get; set; } = new();
}

internal sealed class MpvController : IDisposable
{
    private const string BrowserUa =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private readonly string _mpvPath;
    private readonly string _pipeName;
    private readonly SemaphoreSlim _lifecycleLock = new(1, 1);
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private readonly ConcurrentDictionary<int, TaskCompletionSource<JsonElement>> _pending = new();

    private Process? _process;
    private NamedPipeClientStream? _pipe;
    private StreamWriter? _writer;
    private CancellationTokenSource? _readerCts;
    private Task? _readerTask;
    private IntPtr _widHandle;
    private int _nextReqId = 1;
    private bool _disposed;

    public MpvController()
    {
        _mpvPath = ResolveMpvPath();
        _pipeName = $"citadel-mpv-{Environment.ProcessId}";
    }

    public bool IsBinaryAvailable => File.Exists(_mpvPath);

    private static string ResolveMpvPath()
    {
        string baseDir = AppContext.BaseDirectory;
        string[] candidates =
        {
            Path.Combine(baseDir, "mpv", "mpv.exe"),
            Path.Combine(baseDir, "mpv.exe"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "desktop", "bin", "mpv", "mpv.exe")),
            Path.GetFullPath(Path.Combine(Environment.CurrentDirectory, "desktop", "bin", "mpv", "mpv.exe")),
        };

        foreach (string c in candidates)
        {
            if (File.Exists(c)) return c;
        }
        return candidates[0];
    }

    public async Task StartEmbeddedAsync(IntPtr widHandle)
    {
        _widHandle = widHandle;
        await EnsureStartedAsync();
    }

    private async Task EnsureStartedAsync()
    {
        if (_disposed) throw new ObjectDisposedException(nameof(MpvController));
        await _lifecycleLock.WaitAsync();
        try
        {
            if (_process is { HasExited: false } && _pipe is { IsConnected: true } && _writer != null)
            {
                return;
            }

            CleanupConnectionOnly();

            if (!File.Exists(_mpvPath))
            {
                throw new FileNotFoundException($"Bundled mpv.exe not found at {_mpvPath}");
            }

            if (_process == null || _process.HasExited)
            {
                _process?.Dispose();
                string pipePath = $@"\\.\pipe\{_pipeName}";
                var psi = new ProcessStartInfo
                {
                    FileName = _mpvPath,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardInput = false,
                    RedirectStandardOutput = false,
                    RedirectStandardError = false,
                };

                string[] args =
                {
                    $"--wid={_widHandle.ToInt64()}",
                    "--idle=yes",
                    "--keep-open=yes",
                    "--no-border",
                    "--no-osc",
                    "--osd-level=0",
                    "--input-default-bindings=no",
                    "--input-vo-keyboard=no",
                    "--input-cursor=no",
                    "--cursor-autohide=no",
                    "--hwdec=auto-safe",
                    "--vo=gpu-next",
                    "--gpu-api=d3d11",
                    "--tone-mapping=auto",
                    "--target-colorspace-hint=yes",
                    "--cache=yes",
                    "--demuxer-max-bytes=150MiB",
                    "--demuxer-readahead-secs=30",
                    "--screenshot-format=jpg",
                    "--screenshot-jpeg-quality=85",
                    $"--user-agent={BrowserUa}",
                    $"--input-ipc-server={pipePath}",
                };

                foreach (string arg in args)
                {
                    psi.ArgumentList.Add(arg);
                }

                _process = Process.Start(psi) ?? throw new InvalidOperationException("Failed to start mpv.exe");
                Win32Native.AttachToKillOnCloseJob(_process);
            }

            var deadline = DateTime.UtcNow.AddMilliseconds(4000);
            Exception? lastErr = null;
            while (DateTime.UtcNow < deadline)
            {
                if (_process.HasExited)
                {
                    throw new InvalidOperationException($"mpv.exe exited prematurely with code {_process.ExitCode}");
                }

                try
                {
                    var pipe = new NamedPipeClientStream(".", _pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
                    using var cts = new CancellationTokenSource(400);
                    await pipe.ConnectAsync(cts.Token);
                    _pipe = pipe;
                    _writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, leaveOpen: true)
                    {
                        AutoFlush = true,
                    };
                    _readerCts = new CancellationTokenSource();
                    _readerTask = Task.Run(() => ReadLoopAsync(pipe, _readerCts.Token));
                    return;
                }
                catch (Exception ex)
                {
                    lastErr = ex;
                    await Task.Delay(75);
                }
            }

            throw new TimeoutException($"Timed out connecting to mpv IPC pipe: {lastErr?.Message}");
        }
        finally
        {
            _lifecycleLock.Release();
        }
    }

    private async Task ReadLoopAsync(NamedPipeClientStream pipe, CancellationToken ct)
    {
        try
        {
            using var reader = new StreamReader(pipe, new UTF8Encoding(false), false, 8192, leaveOpen: true);
            while (!ct.IsCancellationRequested && pipe.IsConnected)
            {
                string? line = await reader.ReadLineAsync(ct);
                if (line == null) break;
                if (string.IsNullOrWhiteSpace(line)) continue;

                try
                {
                    using var doc = JsonDocument.Parse(line);
                    if (doc.RootElement.TryGetProperty("request_id", out var reqProp) &&
                        reqProp.ValueKind == JsonValueKind.Number &&
                        reqProp.TryGetInt32(out int reqId) &&
                        _pending.TryRemove(reqId, out var tcs))
                    {
                        tcs.TrySetResult(doc.RootElement.Clone());
                    }
                }
                catch
                {
                    // Ignore malformed lines or async event frames without request_id
                }
            }
        }
        catch
        {
            // Pipe closed / canceled
        }
        finally
        {
            FailAllPending();
        }
    }

    private void FailAllPending()
    {
        foreach (var kv in _pending)
        {
            if (_pending.TryRemove(kv.Key, out var tcs))
            {
                tcs.TrySetCanceled();
            }
        }
    }

    private async Task<JsonElement?> SendCommandAsync(object[] command, int timeoutMs = 1500)
    {
        if (_disposed) return null;
        await EnsureStartedAsync();
        if (_writer == null || _pipe is not { IsConnected: true }) return null;

        int reqId = Interlocked.Increment(ref _nextReqId);
        var tcs = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[reqId] = tcs;

        string json = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["command"] = command,
            ["request_id"] = reqId,
        });

        await _writeLock.WaitAsync();
        try
        {
            await _writer.WriteLineAsync(json);
        }
        catch
        {
            _pending.TryRemove(reqId, out _);
            throw;
        }
        finally
        {
            _writeLock.Release();
        }

        using var cts = new CancellationTokenSource(timeoutMs);
        using var reg = cts.Token.Register(() => tcs.TrySetCanceled());
        try
        {
            return await tcs.Task;
        }
        catch
        {
            _pending.TryRemove(reqId, out _);
            return null;
        }
    }

    public async Task<object> PlayAsync(
        string url,
        string? title,
        double? startSec,
        string? audioLang,
        double? volume,
        bool? muted,
        double? speed,
        string? aspectMode)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return new { ok = false, error = "Missing stream URL" };
        }

        try
        {
            await EnsureStartedAsync();

            if (!string.IsNullOrWhiteSpace(audioLang))
            {
                await SendCommandAsync(new object[] { "set_property", "alang", audioLang.Trim() });
            }

            if (volume.HasValue)
            {
                await SetVolumeAsync(volume.Value);
            }
            if (muted.HasValue)
            {
                await SetMutedAsync(muted.Value);
            }
            if (speed.HasValue)
            {
                await SetSpeedAsync(speed.Value);
            }
            if (!string.IsNullOrWhiteSpace(aspectMode))
            {
                await SetAspectModeAsync(aspectMode);
            }

            string startVal = startSec.HasValue && startSec.Value > 2
                ? startSec.Value.ToString(CultureInfo.InvariantCulture)
                : "none";
            await SendCommandAsync(new object[] { "set_property", "start", startVal });

            if (!string.IsNullOrWhiteSpace(title))
            {
                await SendCommandAsync(new object[] { "set_property", "force-media-title", title });
            }

            await SendCommandAsync(new object[] { "set_property", "pause", false });
            var res = await SendCommandAsync(new object[] { "loadfile", url, "replace" }, 4000);

            if (res.HasValue &&
                res.Value.TryGetProperty("error", out var errProp) &&
                errProp.GetString() is string errStr &&
                errStr != "success")
            {
                return new { ok = false, error = errStr };
            }

            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> PauseAsync()
    {
        try
        {
            await SendCommandAsync(new object[] { "set_property", "pause", true });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> ResumeAsync()
    {
        try
        {
            await SendCommandAsync(new object[] { "set_property", "pause", false });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SeekAsync(double sec)
    {
        try
        {
            await SendCommandAsync(new object[] { "seek", Math.Max(0, sec), "absolute" });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetVolumeAsync(double vol01)
    {
        try
        {
            double mpvVol = Math.Clamp(vol01 * 100.0, 0.0, 100.0);
            await SendCommandAsync(new object[] { "set_property", "volume", mpvVol });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetMutedAsync(bool muted)
    {
        try
        {
            await SendCommandAsync(new object[] { "set_property", "mute", muted });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetSpeedAsync(double rate)
    {
        try
        {
            double clamped = Math.Clamp(rate, 0.25, 4.0);
            await SendCommandAsync(new object[] { "set_property", "speed", clamped });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetAspectModeAsync(string mode)
    {
        try
        {
            switch (mode)
            {
                case "cover":
                    await SendCommandAsync(new object[] { "set_property", "keepaspect", true });
                    await SendCommandAsync(new object[] { "set_property", "panscan", 1.0 });
                    await SendCommandAsync(new object[] { "set_property", "video-aspect-override", -1 });
                    break;
                case "fill":
                    await SendCommandAsync(new object[] { "set_property", "keepaspect", false });
                    await SendCommandAsync(new object[] { "set_property", "panscan", 0.0 });
                    await SendCommandAsync(new object[] { "set_property", "video-aspect-override", -1 });
                    break;
                default:
                    await SendCommandAsync(new object[] { "set_property", "keepaspect", true });
                    await SendCommandAsync(new object[] { "set_property", "panscan", 0.0 });
                    await SendCommandAsync(new object[] { "set_property", "video-aspect-override", -1 });
                    break;
            }
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetAudioTrackAsync(string id)
    {
        try
        {
            object val = int.TryParse(id, out int num) ? num : (string.IsNullOrWhiteSpace(id) ? "auto" : id);
            await SendCommandAsync(new object[] { "set_property", "aid", val });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetSubtitleTrackAsync(string id)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(id) || id.Equals("off", StringComparison.OrdinalIgnoreCase) || id.Equals("no", StringComparison.OrdinalIgnoreCase))
            {
                await SendCommandAsync(new object[] { "set_property", "sid", "no" });
            }
            else if (int.TryParse(id, out int num))
            {
                await SendCommandAsync(new object[] { "set_property", "sid", num });
            }
            else
            {
                await SendCommandAsync(new object[] { "set_property", "sid", id });
            }
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> AddExternalSubtitleAsync(string url)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(url)) return new { ok = false, error = "Missing subtitle URL" };
            await SendCommandAsync(new object[] { "sub-add", url, "select" }, 4000);
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<object> SetSubtitleDelayAsync(double sec)
    {
        try
        {
            await SendCommandAsync(new object[] { "set_property", "sub-delay", sec });
            return new { ok = true };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public async Task<MpvStatusResult> GetStatusAsync()
    {
        var result = new MpvStatusResult();
        if (_process == null || _process.HasExited || _pipe is not { IsConnected: true })
        {
            return result;
        }

        try
        {
            var idleTask = GetPropertyAsync("idle-active");
            var pauseTask = GetPropertyAsync("pause");
            var posTask = GetPropertyAsync("time-pos");
            var durTask = GetPropertyAsync("duration");
            var bufTask = GetPropertyAsync("paused-for-cache");
            var volTask = GetPropertyAsync("volume");
            var muteTask = GetPropertyAsync("mute");
            var tracksTask = GetPropertyAsync("track-list");

            await Task.WhenAll(idleTask, pauseTask, posTask, durTask, bufTask, volTask, muteTask, tracksTask);

            bool idleActive = TryGetBool(idleTask.Result, out bool i) ? i : true;
            result.active = !idleActive;
            result.paused = TryGetBool(pauseTask.Result, out bool p) && p;
            result.positionSec = TryGetDouble(posTask.Result, out double pos) ? Math.Max(0, pos) : 0;
            result.durationSec = TryGetDouble(durTask.Result, out double dur) ? Math.Max(0, dur) : 0;
            result.buffering = TryGetBool(bufTask.Result, out bool buf) && buf;
            result.volume = TryGetDouble(volTask.Result, out double vol) ? Math.Clamp(vol / 100.0, 0, 1) : 1.0;
            result.muted = TryGetBool(muteTask.Result, out bool mut) && mut;

            if (tracksTask.Result is JsonElement tl && tl.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in tl.EnumerateArray())
                {
                    string type = item.TryGetProperty("type", out var tProp) ? tProp.GetString() ?? "" : "";
                    if (type != "audio" && type != "sub") continue;

                    int idNum = item.TryGetProperty("id", out var idProp) && idProp.TryGetInt32(out int v) ? v : 0;
                    if (idNum <= 0) continue;

                    string? lang = item.TryGetProperty("lang", out var lProp) ? lProp.GetString() : null;
                    string? title = item.TryGetProperty("title", out var ttProp) ? ttProp.GetString() : null;
                    string? codec = item.TryGetProperty("codec", out var cProp) ? cProp.GetString() : null;
                    bool selected = item.TryGetProperty("selected", out var sProp) && sProp.ValueKind == JsonValueKind.True;

                    var parts = new List<string>();
                    if (!string.IsNullOrWhiteSpace(title)) parts.Add(title);
                    else if (!string.IsNullOrWhiteSpace(lang)) parts.Add(lang.ToUpperInvariant());
                    else parts.Add($"Track {idNum}");
                    if (!string.IsNullOrWhiteSpace(codec)) parts.Add(codec.ToUpperInvariant());

                    var track = new MpvTrackInfo
                    {
                        id = idNum.ToString(CultureInfo.InvariantCulture),
                        label = string.Join(" · ", parts),
                        lang = lang,
                        codec = codec,
                        selected = selected,
                    };

                    if (type == "audio") result.audioTracks.Add(track);
                    else result.subtitleTracks.Add(track);
                }
            }
        }
        catch
        {
            // Keep safe defaults on transient pipe hiccup
        }

        return result;
    }

    private async Task<JsonElement?> GetPropertyAsync(string name)
    {
        var resp = await SendCommandAsync(new object[] { "get_property", name }, 1200);
        if (resp.HasValue && resp.Value.TryGetProperty("data", out var data))
        {
            return data;
        }
        return null;
    }

    private static bool TryGetBool(JsonElement? el, out bool val)
    {
        val = false;
        if (!el.HasValue) return false;
        if (el.Value.ValueKind == JsonValueKind.True) { val = true; return true; }
        if (el.Value.ValueKind == JsonValueKind.False) { val = false; return true; }
        return false;
    }

    private static bool TryGetDouble(JsonElement? el, out double val)
    {
        val = 0;
        if (!el.HasValue) return false;
        if (el.Value.ValueKind == JsonValueKind.Number && el.Value.TryGetDouble(out double d) && double.IsFinite(d))
        {
            val = d;
            return true;
        }
        return false;
    }

    public async Task<object> CaptureFrameAsync()
    {
        string tempFile = Path.Combine(Path.GetTempPath(), $"citadel-mpv-frame-{Guid.NewGuid():N}.jpg");
        try
        {
            var res = await SendCommandAsync(new object[] { "screenshot-to-file", tempFile, "video" }, 3000);
            if (res.HasValue &&
                res.Value.TryGetProperty("error", out var errProp) &&
                errProp.GetString() is string errStr &&
                errStr != "success")
            {
                return new { ok = false, error = errStr };
            }

            var deadline = DateTime.UtcNow.AddMilliseconds(2500);
            while (DateTime.UtcNow < deadline)
            {
                if (File.Exists(tempFile))
                {
                    var fi = new FileInfo(tempFile);
                    if (fi.Length > 0)
                    {
                        byte[] bytes = await File.ReadAllBytesAsync(tempFile);
                        return new
                        {
                            ok = true,
                            base64 = "data:image/jpeg;base64," + Convert.ToBase64String(bytes),
                        };
                    }
                }
                await Task.Delay(50);
            }

            return new { ok = false, error = "Timed out waiting for MPV frame screenshot" };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
        finally
        {
            try
            {
                if (File.Exists(tempFile)) File.Delete(tempFile);
            }
            catch
            {
                // Ignore temp cleanup
            }
        }
    }

    public async Task<object> StopAsync()
    {
        try
        {
            if (_process is { HasExited: false } && _pipe is { IsConnected: true })
            {
                await SendCommandAsync(new object[] { "stop" }, 1000);
            }
            return new { ok = true };
        }
        catch
        {
            return new { ok = true };
        }
    }

    private void CleanupConnectionOnly()
    {
        try { _readerCts?.Cancel(); } catch { }
        try { _writer?.Dispose(); } catch { }
        try { _pipe?.Dispose(); } catch { }
        _writer = null;
        _pipe = null;
        _readerCts = null;
        _readerTask = null;
        FailAllPending();
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;

        try
        {
            if (_writer != null && _pipe is { IsConnected: true })
            {
                string quitCmd = JsonSerializer.Serialize(new Dictionary<string, object?>
                {
                    ["command"] = new object[] { "quit" },
                    ["request_id"] = Interlocked.Increment(ref _nextReqId),
                });
                _writer.WriteLine(quitCmd);
                _writer.Flush();
            }
        }
        catch
        {
            // Ignore write errors during shutdown
        }

        CleanupConnectionOnly();

        if (_process != null)
        {
            try
            {
                if (!_process.HasExited)
                {
                    if (!_process.WaitForExit(400))
                    {
                        _process.Kill(entireProcessTree: true);
                    }
                }
            }
            catch
            {
                // Ignore exit check errors
            }
            finally
            {
                _process.Dispose();
                _process = null;
            }
        }

        _lifecycleLock.Dispose();
        _writeLock.Dispose();
    }
}
