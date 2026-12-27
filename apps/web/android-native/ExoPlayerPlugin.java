package com.normandytv.app;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.annotation.OptIn;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.net.ConnectException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import okhttp3.Dns;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

@CapacitorPlugin(name = "ExoPlayerPlugin")
public class ExoPlayerPlugin extends Plugin {
    private static final int APP_BG_COLOR = Color.parseColor("#09090b");

    private ExoPlayer player;
    private PlayerView playerView;
    private String currentAspectMode = "contain";
    private boolean currentIsLive = false;
    private boolean currentLowLatency = false;
    private int liveReconnectAttempts = 0;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Runnable pendingReconnect;
    private final Runnable resetReconnectCounter = () -> liveReconnectAttempts = 0;
    private final Timeline.Window timelineWindow = new Timeline.Window();

    private static final class ResilientMobileDns implements Dns {
        private static final long SYSTEM_FRESH_MS = 60_000L;
        private static final long DOH_FRESH_MS = 3 * 60_000L;
        private static final long STALE_MAX_MS = 30 * 60_000L;
        private static final Pattern IPV4_RE = Pattern.compile("^\\d{1,3}(?:\\.\\d{1,3}){3}$");

        private static final class Entry {
            final List<InetAddress> addresses;
            final long freshUntilMs;
            final long staleUntilMs;
            Entry(List<InetAddress> addresses, long freshUntilMs, long staleUntilMs) {
                this.addresses = addresses;
                this.freshUntilMs = freshUntilMs;
                this.staleUntilMs = staleUntilMs;
            }
        }

        private final ConcurrentHashMap<String, Entry> cache = new ConcurrentHashMap<>();
        private final OkHttpClient dohClient = new OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .build();

        private List<InetAddress> sortIpv4First(List<InetAddress> in) {
            List<InetAddress> copy = new ArrayList<>(in);
            Collections.sort(copy, Comparator.comparingInt(a -> (a instanceof Inet4Address) ? 0 : 1));
            return copy;
        }

        private List<InetAddress> resolveViaDoh(String host) {
            String encoded;
            try {
                encoded = URLEncoder.encode(host, "UTF-8");
            } catch (Exception e) {
                encoded = host;
            }
            String[] endpoints = new String[] {
                "https://1.1.1.1/dns-query?name=" + encoded + "&type=A",
                "https://8.8.8.8/resolve?name=" + encoded + "&type=A"
            };
            for (String url : endpoints) {
                Request req = new Request.Builder()
                    .url(url)
                    .header("Accept", "application/dns-json")
                    .get()
                    .build();
                try (Response res = dohClient.newCall(req).execute()) {
                    if (!res.isSuccessful()) continue;
                    ResponseBody body = res.body();
                    if (body == null) continue;
                    String text = body.string();
                    if (text.trim().isEmpty()) continue;
                    JSONObject json = new JSONObject(text);
                    JSONArray answers = json.optJSONArray("Answer");
                    if (answers == null) continue;
                    List<InetAddress> ips = new ArrayList<>();
                    for (int i = 0; i < answers.length(); i++) {
                        JSONObject item = answers.optJSONObject(i);
                        if (item == null || item.optInt("type") != 1) continue;
                        String data = item.optString("data", "").trim();
                        if (!data.isEmpty() && IPV4_RE.matcher(data).matches()) {
                            try {
                                ips.add(InetAddress.getByName(data));
                            } catch (Exception ignored) {
                            }
                        }
                    }
                    if (!ips.isEmpty()) return ips;
                } catch (Exception ignored) {
                }
            }
            return Collections.emptyList();
        }

        @Override
        public List<InetAddress> lookup(String hostname) throws UnknownHostException {
            String host = hostname == null ? "" : hostname.trim().toLowerCase();
            if (host.isEmpty() || IPV4_RE.matcher(host).matches() || host.indexOf(':') >= 0) {
                return Dns.SYSTEM.lookup(hostname);
            }
            long now = System.currentTimeMillis();
            Entry cached = cache.get(host);
            if (cached != null && now < cached.freshUntilMs) {
                return cached.addresses;
            }
            try {
                List<InetAddress> sys = Dns.SYSTEM.lookup(hostname);
                if (sys != null && !sys.isEmpty()) {
                    List<InetAddress> ordered = sortIpv4First(sys);
                    cache.put(host, new Entry(ordered, now + SYSTEM_FRESH_MS, now + STALE_MAX_MS));
                    return ordered;
                }
            } catch (Exception ignored) {
            }
            List<InetAddress> doh = resolveViaDoh(host);
            if (!doh.isEmpty()) {
                List<InetAddress> ordered = sortIpv4First(doh);
                cache.put(host, new Entry(ordered, now + DOH_FRESH_MS, now + STALE_MAX_MS));
                return ordered;
            }
            if (cached != null && now < cached.staleUntilMs) {
                return cached.addresses;
            }
            throw new UnknownHostException("Unable to resolve host " + hostname + " (System DNS + DoH failed)");
        }
    }

    private final ResilientMobileDns resilientDns = new ResilientMobileDns();

    private void cancelPendingReconnect() {
        if (pendingReconnect != null) {
            mainHandler.removeCallbacks(pendingReconnect);
            pendingReconnect = null;
        }
        mainHandler.removeCallbacks(resetReconnectCounter);
    }

    private static boolean hasCause(Throwable root, Class<? extends Throwable> target) {
        Throwable t = root;
        int depth = 0;
        while (t != null && depth < 8) {
            if (target.isInstance(t)) return true;
            t = t.getCause();
            depth++;
        }
        return false;
    }

    private boolean isTelevision() {
        try {
            UiModeManager uiModeManager =
                (UiModeManager) getContext().getSystemService(Context.UI_MODE_SERVICE);
            return uiModeManager != null
                && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
        } catch (Exception ignored) {
            return false;
        }
    }

    private float clampFloat(double value, float min, float max) {
        return Math.max(min, Math.min(max, (float) value));
    }

    private void enterPlaybackFullscreenOnMainThread() {
        Activity activity = getActivity();
        if (activity == null) {
            return;
        }

        Window window = activity.getWindow();
        if (window != null) {
            window.getDecorView().setBackgroundColor(Color.BLACK);
            window.setStatusBarColor(Color.BLACK);
            window.setNavigationBarColor(Color.BLACK);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }

            WindowCompat.setDecorFitsSystemWindows(window, false);
            WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(window, window.getDecorView());
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }

        if (!isTelevision()) {
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        }
    }

    private void exitPlaybackFullscreenOnMainThread() {
        Activity activity = getActivity();
        if (activity == null) {
            return;
        }

        Window window = activity.getWindow();
        if (window != null) {
            WindowCompat.setDecorFitsSystemWindows(window, true);
            WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(window, window.getDecorView());
            controller.show(WindowInsetsCompat.Type.systemBars());
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);

            window.getDecorView().setBackgroundColor(APP_BG_COLOR);
            window.setStatusBarColor(APP_BG_COLOR);
            window.setNavigationBarColor(APP_BG_COLOR);
        }

        if (!isTelevision()) {
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    private void applyAspectModeInternal(String mode) {
        if (mode != null && !mode.trim().isEmpty()) {
            currentAspectMode = mode.trim().toLowerCase();
        }
        if (playerView == null) {
            return;
        }
        int resizeMode;
        if ("cover".equals(currentAspectMode)) {
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM;
        } else if ("fill".equals(currentAspectMode)) {
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FILL;
        } else {
            resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT;
        }
        playerView.setResizeMode(resizeMode);
    }

    private void applyPreferredAudioLang(String lang) {
        if (player == null || lang == null || lang.trim().isEmpty()) {
            return;
        }
        TrackSelectionParameters updated = player.getTrackSelectionParameters()
            .buildUpon()
            .setPreferredAudioLanguage(lang.trim())
            .build();
        player.setTrackSelectionParameters(updated);
    }

    @OptIn(markerClass = UnstableApi.class)
    private void ensurePlayerReadyOnMainThread() {
        if (player == null) {
            DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(15_000, 45_000, 2_500, 5_000)
                .build();

            // Prefer Jellyfin FFmpeg software audio decoders (AC-3/E-AC-3/DTS/TrueHD/Opus/FLAC)
            // while hardware MediaCodec handles H.264/HEVC/AV1 video decoding.
            DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(getContext())
                .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
                .setEnableDecoderFallback(true);

            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .build();

            OkHttpClient okHttpClient = new OkHttpClient.Builder()
                .dns(resilientDns)
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(25, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .retryOnConnectionFailure(true)
                .build();
            OkHttpDataSource.Factory httpFactory = new OkHttpDataSource.Factory(okHttpClient)
                .setUserAgent("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
            DefaultLoadErrorHandlingPolicy retryPolicy = new DefaultLoadErrorHandlingPolicy() {
                @Override
                public int getMinimumLoadableRetryCount(int dataType) {
                    return currentIsLive ? 8 : super.getMinimumLoadableRetryCount(dataType);
                }

                @Override
                public long getRetryDelayMsFor(LoadErrorHandlingPolicy.LoadErrorInfo loadErrorInfo) {
                    if (currentIsLive && loadErrorInfo.errorCount <= 8) {
                        Throwable ex = loadErrorInfo.exception;
                        if (ex instanceof HttpDataSource.InvalidResponseCodeException) {
                            int code = ((HttpDataSource.InvalidResponseCodeException) ex).responseCode;
                            if (code == 403 || code == 404 || code == 410) {
                                return super.getRetryDelayMsFor(loadErrorInfo);
                            }
                        }
                        if (hasCause(ex, UnknownHostException.class)
                            || hasCause(ex, SocketTimeoutException.class)
                            || hasCause(ex, ConnectException.class)
                            || hasCause(ex, HttpDataSource.HttpDataSourceException.class)) {
                            return Math.min(5_000L, loadErrorInfo.errorCount * 1_000L);
                        }
                    }
                    return super.getRetryDelayMsFor(loadErrorInfo);
                }
            };
            DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
                .setConstantBitrateSeekingEnabled(true)
                .setConstantBitrateSeekingAlwaysEnabled(true);
            DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(getContext(), extractorsFactory)
                .setDataSourceFactory(httpFactory)
                .setLoadErrorHandlingPolicy(retryPolicy);

            player = new ExoPlayer.Builder(getContext(), renderersFactory)
                .setMediaSourceFactory(mediaSourceFactory)
                .setLoadControl(loadControl)
                .setAudioAttributes(audioAttributes, true)
                .build();

            player.addListener(new Player.Listener() {
                @Override
                public void onPlaybackStateChanged(int playbackState) {
                    if (playbackState == Player.STATE_READY && player != null && player.getPlayWhenReady()) {
                        mainHandler.removeCallbacks(resetReconnectCounter);
                        if (liveReconnectAttempts > 0) {
                            mainHandler.postDelayed(resetReconnectCounter, 15_000L);
                        }
                    }
                }

                @Override
                public void onPlayerError(PlaybackException error) {
                    boolean isBehindLive = error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW;
                    boolean isTransient = isBehindLive
                        || (error.errorCode >= 2000 && error.errorCode <= 2008)
                        || hasCause(error, UnknownHostException.class)
                        || hasCause(error, SocketTimeoutException.class)
                        || hasCause(error, ConnectException.class);
                    if (currentIsLive && isTransient && liveReconnectAttempts < 3 && player != null) {
                        int attempt = ++liveReconnectAttempts;
                        long delayMs = isBehindLive ? 400L : attempt * 1_500L;
                        if (pendingReconnect != null) {
                            mainHandler.removeCallbacks(pendingReconnect);
                        }
                        pendingReconnect = () -> {
                            pendingReconnect = null;
                            if (player == null) return;
                            MediaItem curItem = player.getCurrentMediaItem();
                            if (curItem != null) {
                                player.setMediaItem(curItem);
                                player.prepare();
                                player.play();
                            }
                        };
                        mainHandler.postDelayed(pendingReconnect, delayMs);
                    }
                }
            });
        }

        if (playerView == null) {
            playerView = new PlayerView(getContext());
            playerView.setUseController(false);
            playerView.setKeepScreenOn(true);
            playerView.setBackgroundColor(Color.BLACK);
            playerView.setShutterBackgroundColor(Color.BLACK);
            applyAspectModeInternal(currentAspectMode);
            playerView.setPlayer(player);

            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.TRANSPARENT);
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

            if (webView.getParent() instanceof ViewGroup) {
                ViewGroup parent = (ViewGroup) webView.getParent();
                parent.setBackgroundColor(Color.BLACK);
                FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
                parent.addView(playerView, 0, params);
            }
        }
    }

    @PluginMethod
    public void loadAndPlay(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Stream url is required");
            return;
        }
        double positionSec = call.getDouble("positionSec", 0.0);
        boolean isLive = Boolean.TRUE.equals(call.getBoolean("isLive", false));
        boolean lowLatencyLive = Boolean.TRUE.equals(call.getBoolean("lowLatencyLive", false));
        String preferredAudioLang = call.getString("preferredAudioLang", null);
        String aspectMode = call.getString("aspectMode", null);
        double volume = call.getDouble("volume", 1.0);
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));
        double playbackRate = call.getDouble("playbackRate", 1.0);

        getBridge().executeOnMainThread(() -> {
            try {
                enterPlaybackFullscreenOnMainThread();
                ensurePlayerReadyOnMainThread();
                cancelPendingReconnect();
                liveReconnectAttempts = 0;
                currentIsLive = isLive;
                currentLowLatency = lowLatencyLive;
                if (aspectMode != null && !aspectMode.trim().isEmpty()) {
                    applyAspectModeInternal(aspectMode);
                }
                applyPreferredAudioLang(preferredAudioLang);
                player.setVolume(muted ? 0f : clampFloat(volume, 0f, 1f));
                player.setPlaybackSpeed(clampFloat(playbackRate, 0.25f, 3.0f));

                MediaItem.Builder itemBuilder = new MediaItem.Builder().setUri(url);
                if (isLive) {
                    MediaItem.LiveConfiguration liveConfig = lowLatencyLive
                        ? new MediaItem.LiveConfiguration.Builder()
                            .setTargetOffsetMs(1_500L)
                            .setMinOffsetMs(500L)
                            .setMaxOffsetMs(3_500L)
                            .setMinPlaybackSpeed(0.97f)
                            .setMaxPlaybackSpeed(1.20f)
                            .build()
                        : new MediaItem.LiveConfiguration.Builder()
                            .setTargetOffsetMs(4_000L)
                            .setMinOffsetMs(1_500L)
                            .setMaxOffsetMs(9_000L)
                            .setMinPlaybackSpeed(0.97f)
                            .setMaxPlaybackSpeed(1.10f)
                            .build();
                    itemBuilder.setLiveConfiguration(liveConfig);
                }
                MediaItem item = itemBuilder.build();
                player.setMediaItem(item);
                if (!isLive && positionSec > 0.0) {
                    player.seekTo((long) (positionSec * 1000.0));
                }
                player.prepare();
                player.setPlayWhenReady(true);
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to start ExoPlayer: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void setAspectMode(PluginCall call) {
        String mode = call.getString("mode", "contain");
        getBridge().executeOnMainThread(() -> {
            applyAspectModeInternal(mode);
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        double volume = call.getDouble("volume", 1.0);
        boolean muted = Boolean.TRUE.equals(call.getBoolean("muted", false));
        getBridge().executeOnMainThread(() -> {
            if (player != null) {
                player.setVolume(muted ? 0f : clampFloat(volume, 0f, 1f));
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setSpeed(PluginCall call) {
        double rate = call.getDouble("rate", 1.0);
        getBridge().executeOnMainThread(() -> {
            if (player != null) {
                player.setPlaybackSpeed(clampFloat(rate, 0.25f, 3.0f));
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (player != null) {
                player.pause();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void resume(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (player != null) {
                player.play();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        double positionSec = 0.0;
        Object rawPos = call.getData() != null ? call.getData().opt("positionSec") : null;
        if (rawPos instanceof Number) {
            positionSec = ((Number) rawPos).doubleValue();
        } else {
            positionSec = call.getDouble("positionSec", 0.0);
        }
        if (Double.isNaN(positionSec) || Double.isInfinite(positionSec)) {
            positionSec = 0.0;
        }
        final double requestedSec = Math.max(0.0, positionSec);
        getBridge().executeOnMainThread(() -> {
            JSObject ret = new JSObject();
            long targetMs = (long) (requestedSec * 1000.0);
            if (player != null) {
                long durMs = player.getDuration();
                if (durMs != C.TIME_UNSET && durMs > 0L) {
                    targetMs = Math.max(0L, Math.min(durMs, targetMs));
                }
                player.seekTo(targetMs);
            }
            ret.put("positionSec", targetMs / 1000.0);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void switchSource(PluginCall call) {
        loadAndPlay(call);
    }

    @PluginMethod
    public void syncLiveEdge(PluginCall call) {
        boolean lowLatency = Boolean.TRUE.equals(call.getBoolean("lowLatency", currentLowLatency));
        getBridge().executeOnMainThread(() -> {
            JSObject ret = new JSObject();
            if (player == null) {
                ret.put("jumpedSec", 0);
                ret.put("alreadyAtEdge", false);
                ret.put("seekable", false);
                call.resolve(ret);
                return;
            }
            currentLowLatency = lowLatency;
            Timeline tl = player.getCurrentTimeline();
            int idx = player.getCurrentMediaItemIndex();
            boolean hasWindow = !tl.isEmpty() && idx >= 0 && idx < tl.getWindowCount();
            long winDur = 0L;
            boolean seekable = false;
            if (hasWindow) {
                tl.getWindow(idx, timelineWindow);
                if (timelineWindow.getDurationMs() != C.TIME_UNSET && timelineWindow.getDurationMs() > 0L) {
                    winDur = timelineWindow.getDurationMs();
                }
                seekable = timelineWindow.isSeekable && winDur > 2_000L;
            }
            long edgeMarginMs = lowLatency ? 800L : 2_000L;
            if (seekable) {
                long target = Math.max(0L, winDur - edgeMarginMs);
                long cur = Math.max(0L, player.getCurrentPosition());
                if (target > cur + 500L) {
                    long jumpedSec = Math.max(1L, (target - cur) / 1000L);
                    player.seekTo(target);
                    player.play();
                    ret.put("jumpedSec", jumpedSec);
                    ret.put("alreadyAtEdge", false);
                    ret.put("seekable", true);
                } else {
                    player.play();
                    ret.put("jumpedSec", 0);
                    ret.put("alreadyAtEdge", true);
                    ret.put("seekable", true);
                }
            } else {
                MediaItem curItem = player.getCurrentMediaItem();
                if (curItem != null) {
                    player.setMediaItem(curItem);
                    player.prepare();
                    player.play();
                }
                ret.put("jumpedSec", 0);
                ret.put("alreadyAtEdge", false);
                ret.put("seekable", false);
                ret.put("reconnected", true);
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void seekLiveBy(PluginCall call) {
        double deltaSec = call.getDouble("deltaSec", 10.0);
        boolean lowLatency = Boolean.TRUE.equals(call.getBoolean("lowLatency", currentLowLatency));
        getBridge().executeOnMainThread(() -> {
            JSObject ret = new JSObject();
            if (player == null) {
                ret.put("ok", false);
                ret.put("seekable", false);
                call.resolve(ret);
                return;
            }
            Timeline tl = player.getCurrentTimeline();
            int idx = player.getCurrentMediaItemIndex();
            boolean hasWindow = !tl.isEmpty() && idx >= 0 && idx < tl.getWindowCount();
            long winDur = 0L;
            boolean seekable = false;
            if (hasWindow) {
                tl.getWindow(idx, timelineWindow);
                if (timelineWindow.getDurationMs() != C.TIME_UNSET && timelineWindow.getDurationMs() > 0L) {
                    winDur = timelineWindow.getDurationMs();
                }
                seekable = timelineWindow.isSeekable && winDur > 2_000L;
            }
            if (!seekable) {
                ret.put("ok", false);
                ret.put("seekable", false);
                call.resolve(ret);
                return;
            }
            long edgeMarginMs = lowLatency ? 500L : 1_500L;
            long maxPos = Math.max(0L, winDur - edgeMarginMs);
            long nextPos = Math.max(0L, Math.min(maxPos, player.getCurrentPosition() + (long) (deltaSec * 1000.0)));
            player.seekTo(nextPos);
            ret.put("ok", true);
            ret.put("seekable", true);
            ret.put("positionSec", nextPos / 1000.0);
            ret.put("behindLiveSec", Math.max(0L, (winDur - nextPos) / 1000L));
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getPosition(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            JSObject ret = new JSObject();
            if (player != null) {
                long posMs = Math.max(0L, player.getCurrentPosition());
                long durMs = player.getDuration() == C.TIME_UNSET ? 0L : Math.max(0L, player.getDuration());
                int pbState = player.getPlaybackState();
                boolean intendedPlaying = player.getPlayWhenReady() && pbState != Player.STATE_ENDED;
                boolean isBuffering = pbState == Player.STATE_BUFFERING;
                ret.put("positionSec", posMs / 1000.0);
                ret.put("durationSec", durMs / 1000.0);
                ret.put("isPlaying", intendedPlaying);
                ret.put("isBuffering", isBuffering);
                if (currentIsLive) {
                    Timeline tl = player.getCurrentTimeline();
                    int idx = player.getCurrentMediaItemIndex();
                    if (!tl.isEmpty() && idx >= 0 && idx < tl.getWindowCount()) {
                        tl.getWindow(idx, timelineWindow);
                        long wDur = (timelineWindow.getDurationMs() != C.TIME_UNSET && timelineWindow.getDurationMs() > 0L)
                            ? timelineWindow.getDurationMs()
                            : durMs;
                        boolean liveSeekable = timelineWindow.isSeekable && wDur > 2_000L;
                        ret.put("liveSeekable", liveSeekable);
                        ret.put("behindLiveSec", liveSeekable ? Math.max(0L, (wDur - posMs) / 1000L) : 0L);
                    } else {
                        ret.put("liveSeekable", false);
                        ret.put("behindLiveSec", 0L);
                    }
                }
            } else {
                ret.put("positionSec", 0.0);
                ret.put("durationSec", 0.0);
                ret.put("isPlaying", false);
            }
            call.resolve(ret);
        });
    }

    @OptIn(markerClass = UnstableApi.class)
    @PluginMethod
    public void captureFrame(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (playerView == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
                JSObject empty = new JSObject();
                empty.put("base64", "");
                call.resolve(empty);
                return;
            }

            View surface = playerView.getVideoSurfaceView();
            if (!(surface instanceof SurfaceView) || surface.getWidth() <= 0 || surface.getHeight() <= 0) {
                JSObject empty = new JSObject();
                empty.put("base64", "");
                call.resolve(empty);
                return;
            }

            SurfaceView sv = (SurfaceView) surface;
            int targetWidth = Math.min(640, sv.getWidth());
            int targetHeight = Math.max(1, Math.round((float) sv.getHeight() * targetWidth / sv.getWidth()));
            Bitmap bitmap = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888);

            try {
                PixelCopy.request(sv, bitmap, copyResult -> {
                    JSObject ret = new JSObject();
                    if (copyResult == PixelCopy.SUCCESS) {
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        bitmap.compress(Bitmap.CompressFormat.JPEG, 72, baos);
                        String encoded = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                        ret.put("base64", "data:image/jpeg;base64," + encoded);
                    } else {
                        ret.put("base64", "");
                    }
                    bitmap.recycle();
                    call.resolve(ret);
                }, new Handler(Looper.getMainLooper()));
            } catch (Exception e) {
                bitmap.recycle();
                JSObject empty = new JSObject();
                empty.put("base64", "");
                call.resolve(empty);
            }
        });
    }

    @OptIn(markerClass = UnstableApi.class)
    @PluginMethod
    public void getTracks(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            JSArray audioArr = new JSArray();
            JSArray subArr = new JSArray();

            if (player != null) {
                List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
                for (int gIdx = 0; gIdx < groups.size(); gIdx++) {
                    Tracks.Group g = groups.get(gIdx);
                    int type = g.getType();
                    if (type != C.TRACK_TYPE_AUDIO && type != C.TRACK_TYPE_TEXT) {
                        continue;
                    }
                    for (int tIdx = 0; tIdx < g.length; tIdx++) {
                        Format fmt = g.getTrackFormat(tIdx);
                        String lang = fmt.language;
                        String baseLabel = fmt.label != null && !fmt.label.trim().isEmpty()
                            ? fmt.label.trim()
                            : (lang != null && !lang.trim().isEmpty() ? lang.toUpperCase() : "Track " + (tIdx + 1));

                        StringBuilder display = new StringBuilder(baseLabel);
                        if (type == C.TRACK_TYPE_AUDIO) {
                            if (lang != null && !lang.trim().isEmpty()
                                && !baseLabel.toLowerCase().contains(lang.toLowerCase())) {
                                display.append(" (").append(lang.toUpperCase()).append(")");
                            }
                            if (fmt.sampleMimeType != null && !fmt.sampleMimeType.trim().isEmpty()) {
                                String codec = fmt.sampleMimeType
                                    .replace("audio/", "")
                                    .replace("vnd.dts.hd", "DTS-HD")
                                    .replace("vnd.dts", "DTS")
                                    .replace("true-hd", "TrueHD")
                                    .replace("eac3-joc", "E-AC3 Atmos")
                                    .replace("eac3", "E-AC3")
                                    .replace("ac3", "AC3")
                                    .replace("mp4a-latm", "AAC")
                                    .toUpperCase();
                                display.append(" · ").append(codec);
                            }
                            if (fmt.channelCount > 0) {
                                display.append(" · ").append(fmt.channelCount).append("ch");
                            }
                        }

                        JSObject obj = new JSObject();
                        obj.put("id", gIdx + ":" + tIdx);
                        obj.put("label", display.toString());
                        if (lang != null && !lang.trim().isEmpty()) {
                            obj.put("lang", lang.trim());
                        }
                        obj.put("enabled", g.isTrackSelected(tIdx));
                        if (type == C.TRACK_TYPE_AUDIO) {
                            audioArr.put(obj);
                        } else {
                            subArr.put(obj);
                        }
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("audio", audioArr);
            ret.put("subtitles", subArr);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void selectTrack(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String[] parts = trackId != null ? trackId.split(":") : new String[0];
        if (parts.length != 2) {
            call.resolve();
            return;
        }
        getBridge().executeOnMainThread(() -> {
            if (player != null) {
                try {
                    int gIdx = Integer.parseInt(parts[0]);
                    int tIdx = Integer.parseInt(parts[1]);
                    List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
                    if (gIdx >= 0 && gIdx < groups.size()) {
                        Tracks.Group group = groups.get(gIdx);
                        TrackSelectionOverride override = new TrackSelectionOverride(group.getMediaTrackGroup(), tIdx);
                        player.setTrackSelectionParameters(
                            player.getTrackSelectionParameters()
                                .buildUpon()
                                .clearOverridesOfType(group.getType())
                                .addOverride(override)
                                .build()
                        );
                    }
                } catch (Exception ignored) {
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            releaseInternal();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        releaseInternal();
        super.handleOnDestroy();
    }

    private void releaseInternal() {
        cancelPendingReconnect();
        liveReconnectAttempts = 0;
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        if (playerView != null) {
            if (playerView.getParent() instanceof ViewGroup) {
                ViewGroup parent = (ViewGroup) playerView.getParent();
                parent.removeView(playerView);
                parent.setBackgroundColor(APP_BG_COLOR);
            }
            playerView.setPlayer(null);
            playerView = null;
        }
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.setBackgroundColor(APP_BG_COLOR);
        }
        exitPlaybackFullscreenOnMainThread();
    }
}
