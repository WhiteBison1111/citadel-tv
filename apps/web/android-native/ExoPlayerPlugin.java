package com.normandytv.app;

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
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.util.List;

@CapacitorPlugin(name = "ExoPlayerPlugin")
public class ExoPlayerPlugin extends Plugin {
    private ExoPlayer player;
    private PlayerView playerView;

    @OptIn(markerClass = UnstableApi.class)
    private void ensurePlayerReadyOnMainThread() {
        if (player == null) {
            DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(15_000, 45_000, 2_500, 5_000)
                .build();

            player = new ExoPlayer.Builder(getContext())
                .setLoadControl(loadControl)
                .build();
        }

        if (playerView == null) {
            playerView = new PlayerView(getContext());
            playerView.setUseController(false);
            playerView.setKeepScreenOn(true);
            playerView.setPlayer(player);

            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.TRANSPARENT);
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

            if (webView.getParent() instanceof ViewGroup) {
                ViewGroup parent = (ViewGroup) webView.getParent();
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

        getBridge().executeOnMainThread(() -> {
            try {
                ensurePlayerReadyOnMainThread();
                MediaItem item = MediaItem.fromUri(url);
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
        double positionSec = call.getDouble("positionSec", 0.0);
        getBridge().executeOnMainThread(() -> {
            if (player != null) {
                player.seekTo((long) (Math.max(0.0, positionSec) * 1000.0));
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void switchSource(PluginCall call) {
        loadAndPlay(call);
    }

    @PluginMethod
    public void getPosition(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            JSObject ret = new JSObject();
            if (player != null) {
                long posMs = Math.max(0L, player.getCurrentPosition());
                long durMs = player.getDuration() == C.TIME_UNSET ? 0L : Math.max(0L, player.getDuration());
                ret.put("positionSec", posMs / 1000.0);
                ret.put("durationSec", durMs / 1000.0);
                ret.put("isPlaying", player.isPlaying());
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
                        String lang = g.getTrackFormat(tIdx).language;
                        String label = g.getTrackFormat(tIdx).label;
                        String display = label != null ? label : (lang != null ? lang.toUpperCase() : "Track " + (tIdx + 1));

                        JSObject obj = new JSObject();
                        obj.put("id", gIdx + ":" + tIdx);
                        obj.put("label", display);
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
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        if (playerView != null) {
            if (playerView.getParent() instanceof ViewGroup) {
                ((ViewGroup) playerView.getParent()).removeView(playerView);
            }
            playerView.setPlayer(null);
            playerView = null;
        }
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            webView.setBackgroundColor(Color.parseColor("#09090b"));
        }
    }
}
