using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace CitadelTV.Shell;

internal sealed class ThumbServer : IDisposable
{
    private const string BrowserUa =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private readonly string _ffmpegPath;
    private readonly HttpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly ConcurrentDictionary<string, byte[]> _thumbCache = new();
    private readonly ConcurrentQueue<string> _cacheOrder = new();
    private readonly SemaphoreSlim _ffmpegGate = new(1, 1);

    private Task? _listenTask;

    public int Port { get; }
    public string Url => $"http://127.0.0.1:{Port}";

    public ThumbServer()
    {
        _ffmpegPath = ResolveFfmpegPath();
        Port = FindFreePort();
        _listener = new HttpListener();
        _listener.Prefixes.Add($"http://127.0.0.1:{Port}/");
    }

    private static int FindFreePort()
    {
        using var tcp = new TcpListener(IPAddress.Loopback, 0);
        tcp.Start();
        return ((IPEndPoint)tcp.LocalEndpoint).Port;
    }

    private static string ResolveFfmpegPath()
    {
        string baseDir = AppContext.BaseDirectory;
        string[] candidates =
        {
            Path.Combine(baseDir, "ffmpeg", "ffmpeg.exe"),
            Path.Combine(baseDir, "ffmpeg.exe"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "desktop", "node_modules", "ffmpeg-static", "ffmpeg.exe")),
            Path.GetFullPath(Path.Combine(Environment.CurrentDirectory, "desktop", "node_modules", "ffmpeg-static", "ffmpeg.exe")),
        };

        foreach (string c in candidates)
        {
            if (File.Exists(c)) return c;
        }
        return candidates[0];
    }

    public void Start()
    {
        _listener.Start();
        _listenTask = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener.IsListening)
        {
            try
            {
                var ctx = await _listener.GetContextAsync();
                _ = Task.Run(() => HandleRequestAsync(ctx, ct), ct);
            }
            catch (HttpListenerException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch
            {
                // Continue listening
            }
        }
    }

    private async Task HandleRequestAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        AddCorsHeaders(res);

        try
        {
            if (req.HttpMethod == "OPTIONS")
            {
                res.StatusCode = 204;
                res.Close();
                return;
            }

            if (req.HttpMethod != "GET" && req.HttpMethod != "HEAD")
            {
                await WriteJsonAsync(res, 405, new { ok = false, error = "Method not allowed" });
                return;
            }

            string path = req.Url?.AbsolutePath ?? "/";

            if (path == "/health" || path == "/")
            {
                bool hasFfmpeg = File.Exists(_ffmpegPath);
                await WriteJsonAsync(res, 200, new
                {
                    ok = true,
                    service = "citadel-shell",
                    thumbs = hasFfmpeg,
                    hls = false,
                });
                return;
            }

            if (path == "/thumb")
            {
                string targetUrl = req.QueryString["url"] ?? "";
                if (!IsSafeHttpUrl(targetUrl))
                {
                    await WriteJsonAsync(res, 400, new { ok = false, error = "Invalid or blocked URL" });
                    return;
                }

                if (!File.Exists(_ffmpegPath))
                {
                    await WriteJsonAsync(res, 404, new { ok = false, error = "ffmpeg unavailable" });
                    return;
                }

                double sec = double.TryParse(req.QueryString["t"], NumberStyles.Float, CultureInfo.InvariantCulture, out double parsedSec)
                    ? Math.Max(0, Math.Round(parsedSec))
                    : 0;
                string cacheKey = $"{targetUrl}|{sec.ToString(CultureInfo.InvariantCulture)}";

                if (_thumbCache.TryGetValue(cacheKey, out byte[]? cachedJpeg))
                {
                    await WriteJpegAsync(res, cachedJpeg, req.HttpMethod == "HEAD");
                    return;
                }

                byte[]? jpg = await ExtractThumbnailAsync(targetUrl, sec, ct);
                if (jpg == null || jpg.Length < 100)
                {
                    await WriteJsonAsync(res, 404, new { ok = false, error = "Thumbnail unavailable" });
                    return;
                }

                CacheThumb(cacheKey, jpg);
                await WriteJpegAsync(res, jpg, req.HttpMethod == "HEAD");
                return;
            }

            await WriteJsonAsync(res, 404, new { ok = false, error = "Not found" });
        }
        catch
        {
            try
            {
                res.StatusCode = 500;
                res.Close();
            }
            catch
            {
                // Ignore closed response
            }
        }
    }

    private void CacheThumb(string key, byte[] jpg)
    {
        if (_thumbCache.TryAdd(key, jpg))
        {
            _cacheOrder.Enqueue(key);
            while (_thumbCache.Count > 80 && _cacheOrder.TryDequeue(out string? oldest))
            {
                _thumbCache.TryRemove(oldest, out _);
            }
        }
    }

    private async Task<byte[]?> ExtractThumbnailAsync(string url, double sec, CancellationToken outerCt)
    {
        await _ffmpegGate.WaitAsync(outerCt);
        try
        {
            using var proc = new Process();
            proc.StartInfo = new ProcessStartInfo
            {
                FileName = _ffmpegPath,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };

            string[] args =
            {
                "-hide_banner",
                "-loglevel",
                "error",
                "-user_agent",
                BrowserUa,
                "-ss",
                sec.ToString(CultureInfo.InvariantCulture),
                "-i",
                url,
                "-frames:v",
                "1",
                "-vf",
                "scale=320:-2",
                "-q:v",
                "5",
                "-f",
                "image2pipe",
                "-vcodec",
                "mjpeg",
                "pipe:1",
            };
            foreach (string arg in args) proc.StartInfo.ArgumentList.Add(arg);

            proc.Start();
            Win32Native.AttachToKillOnCloseJob(proc);

            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(outerCt);
            timeoutCts.CancelAfter(8000);

            using var ms = new MemoryStream();
            var copyTask = proc.StandardOutput.BaseStream.CopyToAsync(ms, timeoutCts.Token);
            var errDrain = proc.StandardError.ReadToEndAsync(timeoutCts.Token);

            try
            {
                await copyTask;
                await proc.WaitForExitAsync(timeoutCts.Token);
            }
            catch
            {
                try { if (!proc.HasExited) proc.Kill(entireProcessTree: true); } catch { }
                return null;
            }

            _ = errDrain;
            return proc.ExitCode == 0 ? ms.ToArray() : null;
        }
        finally
        {
            _ffmpegGate.Release();
        }
    }

    private static bool IsSafeHttpUrl(string raw)
    {
        if (!Uri.TryCreate(raw, UriKind.Absolute, out var uri)) return false;
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return false;

        string host = uri.Host.Trim('[', ']').ToLowerInvariant();
        if (host == "localhost" || host == "::1" || host.EndsWith(".local") || host.EndsWith(".internal") || host.EndsWith(".localhost"))
        {
            return false;
        }

        if (IPAddress.TryParse(host, out var ip))
        {
            if (IPAddress.IsLoopback(ip)) return false;
            byte[] b = ip.GetAddressBytes();
            if (ip.AddressFamily == AddressFamily.InterNetwork && b.Length == 4)
            {
                if (b[0] == 10 || b[0] == 127 || b[0] == 0) return false;
                if (b[0] == 169 && b[1] == 254) return false;
                if (b[0] == 192 && b[1] == 168) return false;
                if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return false;
                if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return false;
            }
        }

        return true;
    }

    private static void AddCorsHeaders(HttpListenerResponse res)
    {
        res.Headers["Access-Control-Allow-Origin"] = "*";
        res.Headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS";
        res.Headers["Access-Control-Allow-Headers"] = "Range, Content-Type, Accept, *";
        res.Headers["Access-Control-Expose-Headers"] = "Content-Length, Content-Type";
        res.Headers["Access-Control-Allow-Private-Network"] = "true";
    }

    private static async Task WriteJsonAsync(HttpListenerResponse res, int status, object payload)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
        res.StatusCode = status;
        res.ContentType = "application/json; charset=utf-8";
        res.Headers["Cache-Control"] = "no-store";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes);
        res.Close();
    }

    private static async Task WriteJpegAsync(HttpListenerResponse res, byte[] bytes, bool headOnly)
    {
        res.StatusCode = 200;
        res.ContentType = "image/jpeg";
        res.Headers["Cache-Control"] = "public, max-age=3600";
        res.ContentLength64 = bytes.Length;
        if (!headOnly)
        {
            await res.OutputStream.WriteAsync(bytes);
        }
        res.Close();
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); } catch { }
        try { _listener.Close(); } catch { }
        _ffmpegGate.Dispose();
        _cts.Dispose();
    }
}
