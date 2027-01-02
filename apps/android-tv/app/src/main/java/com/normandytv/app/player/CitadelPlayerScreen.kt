package com.normandytv.app.player

import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.graphics.Typeface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.LruCache
import android.util.TypedValue
import android.view.KeyEvent as AndroidKeyEvent
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AspectRatio
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ClosedCaption
import androidx.compose.material.icons.rounded.Forward10
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Replay10
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultAllocator
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import coil.Coil
import coil.compose.AsyncImage
import com.normandytv.app.data.ActorProfile
import com.normandytv.app.data.AppearancePrefs
import com.normandytv.app.data.ExternalSubtitleTrack
import com.normandytv.app.data.MediaSegment
import com.normandytv.app.data.PlaybackRequest
import com.normandytv.app.data.ResilientDns
import com.normandytv.app.data.ResolvedStream
import com.normandytv.app.data.XRayResult
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.URI
import java.net.UnknownHostException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.resume

internal val SharedPlaybackOkHttpClient: OkHttpClient by lazy {
    val dispatcher = Dispatcher().apply {
        maxRequests = 32
        maxRequestsPerHost = 16
    }
    OkHttpClient.Builder()
        .dispatcher(dispatcher)
        .dns(ResilientDns)
        .protocols(listOf(Protocol.HTTP_1_1))
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()
}

private data class TrackChoice(
    val id: String,
    val label: String,
    val lang: String,
    val groupIndex: Int,
    val trackIndex: Int,
    val selected: Boolean,
    val isOff: Boolean = false,
    val isExternal: Boolean = false,
    val isForced: Boolean = false,
)

private val LANG_ALIASES: Map<String, Set<String>> = mapOf(
    "eng" to setOf("en", "eng", "english"),
    "spa" to setOf("es", "spa", "spanish", "espanol", "español"),
    "fra" to setOf("fr", "fra", "fre", "french", "francais", "français"),
    "deu" to setOf("de", "deu", "ger", "german", "deutsch"),
    "por" to setOf("pt", "por", "portuguese"),
    "jpn" to setOf("ja", "jpn", "japanese"),
    "kor" to setOf("ko", "kor", "korean"),
    "ita" to setOf("it", "ita", "italian"),
    "zho" to setOf("zh", "zho", "chi", "chinese", "mandarin", "cantonese"),
    "hin" to setOf("hi", "hin", "hindi"),
    "ara" to setOf("ar", "ara", "arabic"),
    "rus" to setOf("ru", "rus", "russian"),
)

private fun matchesLang(trackLang: String, trackLabel: String, targetCode: String?): Boolean {
    if (targetCode.isNullOrBlank() || targetCode.equals("off", true) || targetCode.equals("und", true)) return false
    val tl = trackLang.lowercase().trim()
    val lb = trackLabel.lowercase().trim()
    val code = targetCode.lowercase().trim()
    val aliases = LANG_ALIASES.entries.firstOrNull { (k, vals) -> k == code || code in vals }?.value ?: setOf(code)
    return aliases.any { a ->
        tl == a || tl.startsWith("$a-") || tl.startsWith("${a}_") || Regex("\\b${Regex.escape(a)}\\b").containsMatchIn(lb)
    }
}

private fun buildCaptionStyle(appearance: AppearancePrefs): CaptionStyleCompat {
    val fg = runCatching { AndroidColor.parseColor(appearance.subtitleTextColor) }.getOrDefault(AndroidColor.WHITE)
    val bgBase = runCatching { AndroidColor.parseColor(appearance.subtitleBgColor) }.getOrDefault(AndroidColor.BLACK)
    val bgPct = if (appearance.subtitleBgStyle == "none") 0 else appearance.subtitleBgOpacityPct.coerceIn(0, 100)
    val bg = if (bgPct <= 0) {
        AndroidColor.TRANSPARENT
    } else {
        val alphaByte = ((bgPct * 255) / 100).coerceIn(0, 255)
        AndroidColor.argb(alphaByte, AndroidColor.red(bgBase), AndroidColor.green(bgBase), AndroidColor.blue(bgBase))
    }
    val edgeType = when (appearance.subtitleEdge) {
        "outline" -> CaptionStyleCompat.EDGE_TYPE_OUTLINE
        "none" -> CaptionStyleCompat.EDGE_TYPE_NONE
        else -> CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW
    }
    val typeface = when (appearance.subtitleFont) {
        "serif" -> Typeface.SERIF
        "mono" -> Typeface.MONOSPACE
        "condensed" -> Typeface.create("sans-serif-condensed", Typeface.BOLD)
        "rounded" -> Typeface.create("sans-serif-medium", Typeface.NORMAL)
        else -> Typeface.SANS_SERIF
    }
    // Paint background via `windowColor` (single pass with clean horizontal padding) instead of
    // `backgroundColor`, which Media3's SubtitlePainter double-paints on both edgeLayout and
    // textLayout when drop-shadow or outline edge styles are active (making low opacities look opaque).
    return CaptionStyleCompat(
        fg,
        AndroidColor.TRANSPARENT,
        bg,
        edgeType,
        AndroidColor.BLACK,
        typeface,
    )
}

private fun subtitleSp(sizeKey: String): Float = when (sizeKey) {
    "xs" -> 14f
    "sm" -> 17f
    "lg" -> 24f
    "xl" -> 28f
    "xxl" -> 34f
    else -> 20f
}

private suspend fun capturePlayerViewFrame(
    playerView: PlayerView?,
    videoW: Int,
    videoH: Int,
    maxWidth: Int = 960,
): Bitmap? {
    val surface = playerView?.videoSurfaceView ?: return null
    val srcW = when {
        videoW > 0 -> videoW
        surface.width > 0 -> surface.width
        else -> return null
    }
    val srcH = when {
        videoH > 0 -> videoH
        surface.height > 0 -> surface.height
        else -> return null
    }
    val outW = srcW.coerceAtMost(maxWidth).coerceAtLeast(64)
    val outH = ((srcH.toFloat() / srcW.coerceAtLeast(1)) * outW).toInt().coerceIn(48, (maxWidth * 9) / 10)

    if (surface is TextureView) {
        return withContext(Dispatchers.Main) {
            runCatching { surface.getBitmap(outW, outH) }.getOrNull()
        }
    }
    if (surface is SurfaceView && surface.holder.surface.isValid) {
        return withTimeoutOrNull(1500L) {
            suspendCancellableCoroutine<Bitmap?> { cont ->
                val bmp = runCatching { Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888) }.getOrNull()
                if (bmp == null) {
                    if (cont.isActive) cont.resume(null)
                    return@suspendCancellableCoroutine
                }
                val started = runCatching {
                    PixelCopy.request(
                        surface,
                        bmp,
                        { result ->
                            if (result == PixelCopy.SUCCESS) {
                                if (cont.isActive) cont.resume(bmp)
                            } else {
                                bmp.recycle()
                                if (cont.isActive) cont.resume(null)
                            }
                        },
                        Handler(Looper.getMainLooper()),
                    )
                }.isSuccess
                if (!started) {
                    bmp.recycle()
                    if (cont.isActive) cont.resume(null)
                }
                cont.invokeOnCancellation {
                    // PixelCopy has no cancel API; bitmap may still be written before GC
                }
            }
        }
    }
    return null
}

private suspend fun extractVideoFrame(url: String, timeMs: Long): Bitmap? = withContext(Dispatchers.IO) {
    if (!url.startsWith("http") || url.contains(".m3u8", true)) return@withContext null
    var retriever: MediaMetadataRetriever? = null
    try {
        retriever = MediaMetadataRetriever()
        retriever.setDataSource(url, hashMapOf("User-Agent" to "Mozilla/5.0"))
        val bmp = retriever.getFrameAtTime(timeMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
        if (bmp != null) {
            val w = 320
            val h = ((bmp.height.toFloat() / bmp.width.coerceAtLeast(1)) * w).toInt().coerceIn(120, 240)
            Bitmap.createScaledBitmap(bmp, w, h, true)
        } else null
    } catch (_: Throwable) {
        null
    } finally {
        runCatching { retriever?.release() }
    }
}

private fun bitmapToBase64Jpeg(bmp: Bitmap): String? = runCatching {
    val out = ByteArrayOutputStream()
    bmp.compress(Bitmap.CompressFormat.JPEG, 76, out)
    "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
}.getOrNull()

@OptIn(UnstableApi::class)
@Composable
fun CitadelPlayerScreen(
    request: PlaybackRequest,
    appearance: AppearancePrefs,
    accentColor: Color,
    workerBaseUrl: String = "",
    isOverlayActive: Boolean = false,
    onUpdateAppearance: ((AppearancePrefs) -> AppearancePrefs) -> Unit,
    onProgressSave: (positionSec: Int, durationSec: Int) -> Unit,
    onAnalyzeXRay: suspend (positionSec: Int, frameBase64: String?) -> XRayResult?,
    onLoadActor: suspend (actorId: Int) -> ActorProfile?,
    onOpenFullActorProfile: (actorId: Int) -> Unit,
    onPrefetchNextEpisode: () -> Unit = {},
    onPlayNextEpisode: () -> Unit = {},
    onMarkWatched: () -> Unit = {},
    onSwitchSource: (ResolvedStream) -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val currentRequest by rememberUpdatedState(request)
    val currentAppearance by rememberUpdatedState(appearance)
    val currentOnPrefetchNext by rememberUpdatedState(onPrefetchNextEpisode)
    val currentOnPlayNext by rememberUpdatedState(onPlayNextEpisode)
    val currentOnMarkWatched by rememberUpdatedState(onMarkWatched)
    var currentUrl by remember(request.url) { mutableStateOf(request.url) }
    var triedUrls by remember(request.url) { mutableStateOf(setOf(request.url)) }
    var connectingNote by remember(request.url) { mutableStateOf("Connecting to stream...") }
    var hasRenderedFirstFrame by remember(currentUrl) { mutableStateOf(false) }
    var forceHevcFallback by remember(currentUrl) { mutableStateOf(false) }
    var limitAudioTo51 by remember(currentUrl) { mutableStateOf(false) }
    var activeVideoBadge by remember(currentUrl) { mutableStateOf<String?>(null) }

    // Buffer-preserving sidecar external subtitle & 2-tier built-in auto-sync state
    var activeExternalSub by remember(currentUrl) { mutableStateOf<ExternalSubtitleTrack?>(null) }
    var sidecarCues by remember(currentUrl) { mutableStateOf<List<SidecarCue>>(emptyList()) }
    var sidecarLoading by remember(currentUrl) { mutableStateOf(false) }
    var sidecarOffsetMs by remember(currentUrl) { mutableLongStateOf(0L) }
    var sidecarSpeedScale by remember(currentUrl) { mutableStateOf(1.0) }
    var sidecarAutoSynced by remember(currentUrl) { mutableStateOf(false) }
    var sidecarSyncMethod by remember(currentUrl) { mutableStateOf<String?>(null) }
    var sidecarSyncTrigger by remember(currentUrl) { mutableIntStateOf(0) }
    var userManuallyPickedSub by remember(currentUrl) { mutableStateOf(false) }
    var autoExternalAttempted by remember(currentUrl) { mutableStateOf(false) }
    var failedExternalSubUrls by remember(currentUrl) { mutableStateOf<Set<String>>(emptySet()) }
    var sidecarSubtitleViewRef by remember { mutableStateOf<SubtitleView?>(null) }
    val sidecarAutoSync = remember(currentUrl) { SidecarAutoSync() }
    val audioSyncEngine = remember { AudioSubtitleSyncEngine() }
    var sidecarLoadJob by remember { mutableStateOf<Job?>(null) }
    val preferHevcOverDvRef = remember { AtomicBoolean(false) }
    val isRemuxOrDvP7Ref = remember { AtomicBoolean(false) }
    val activeStreamMeta = remember(currentUrl, request.streams) {
        request.streams.firstOrNull { it.url == currentUrl }
    }
    val latestActiveStreamMeta by rememberUpdatedState(activeStreamMeta)
    val nativeDv7Supported = remember(context) { supportsNativeDvProfile7(context) }
    var liveReconnectAttempts by remember(currentUrl) { mutableIntStateOf(0) }
    var vodReconnectAttempts by remember(currentUrl) { mutableIntStateOf(0) }
    var reconnectJob by remember { mutableStateOf<Job?>(null) }
    var resumeOverrideMs by remember(request.url) {
        mutableLongStateOf(if (!request.isLive && request.startPositionSec > 5) request.startPositionSec * 1000L else 0L)
    }
    var isPlaying by remember { mutableStateOf(true) }
    var isBuffering by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var posMs by remember { mutableLongStateOf(0L) }
    var durMs by remember { mutableLongStateOf(0L) }
    var pendingSeekTargetMs by remember(currentUrl) { mutableLongStateOf(-1L) }
    var seekHoldUntilMs by remember(currentUrl) { mutableLongStateOf(0L) }
    var seekCommitJob by remember { mutableStateOf<Job?>(null) }
    var clockNowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var liveLowLatency by remember(request.url) { mutableStateOf(false) }
    var liveWindowDurationMs by remember(currentUrl) { mutableLongStateOf(0L) }
    var liveBehindSec by remember(currentUrl) { mutableLongStateOf(0L) }
    var liveSeekable by remember(currentUrl) { mutableStateOf(false) }
    val timelineWindow = remember { Timeline.Window() }
    val liveSpeeds = remember { listOf(1.0f, 1.1f, 1.25f) }
    var liveSpeedIdx by remember(currentUrl) { mutableIntStateOf(0) }
    var controlsVisible by remember { mutableStateOf(true) }
    var lastInteractionMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var aspectModeIdx by remember { mutableIntStateOf(0) }
    var speedIdx by remember { mutableIntStateOf(1) }
    var showTracksDrawer by remember { mutableStateOf(false) }
    var tracksDrawerTab by remember { mutableStateOf("subtitles") }
    var showSourcesDrawer by remember { mutableStateOf(false) }
    var showXRayDrawer by remember { mutableStateOf(false) }
    var showAllAudio by remember { mutableStateOf(false) }
    var showAllSubs by remember { mutableStateOf(false) }
    var audioChoices by remember { mutableStateOf<List<TrackChoice>>(emptyList()) }
    var subChoices by remember { mutableStateOf<List<TrackChoice>>(emptyList()) }
    var skipToast by remember { mutableStateOf<String?>(null) }
    var hiddenFloatingSkipKeys by remember(currentUrl) { mutableStateOf<Set<String>>(emptySet()) }
    var skippedSponsorKeys by remember { mutableStateOf<Set<String>>(emptySet()) }
    var autoSubApplied by remember(currentUrl) { mutableStateOf(false) }

    // Autoplay next episode & 3–5 min background prefetch state
    var prefetchTriggered by remember(currentUrl) { mutableStateOf(false) }
    var upNextTriggered by remember(currentUrl) { mutableStateOf(false) }
    var upNextFloatingVisible by remember(currentUrl) { mutableStateOf(false) }
    var upNextAutoHidden by remember(currentUrl) { mutableStateOf(false) }
    var upNextDismissed by remember(currentUrl) { mutableStateOf(false) }
    var transitioningToNext by remember(currentUrl) { mutableStateOf(false) }
    var autoMarkedWatched by remember(currentUrl) { mutableStateOf(false) }

    // Minimal Left/Right quick-seek HUD (shows ONLY seekbar + delta; full settings open on OK/Up/Down/Menu).
    var quickSeekVisible by remember { mutableStateOf(false) }
    var quickSeekDeltaSec by remember { mutableIntStateOf(0) }
    var lastQuickSeekMs by remember { mutableLongStateOf(0L) }

    // Thumbnail scrub state (Tier 1 persistent retriever + Tier 2 live ExoPlayer PixelCopy fallback)
    var playerViewRef by remember { mutableStateOf<PlayerView?>(null) }
    var isScrubFocused by remember { mutableStateOf(false) }
    var scrubMs by remember { mutableLongStateOf(-1L) }
    var preScrubPosMs by remember { mutableLongStateOf(0L) }
    var wasPlayingBeforeScrub by remember { mutableStateOf(false) }
    var liveScrubMoved by remember { mutableStateOf(false) }
    var scrubLoading by remember { mutableStateOf(false) }
    var scrubThumb by remember { mutableStateOf<Bitmap?>(null) }
    val thumbCache = remember(currentUrl) { LruCache<Long, Bitmap>(28) }
    var retrieverRef by remember(currentUrl) { mutableStateOf<MediaMetadataRetriever?>(null) }
    val retrieverMutex = remember(currentUrl) { Mutex() }
    var retrieverReady by remember(currentUrl) { mutableStateOf(false) }
    var retrieverFailed by remember(currentUrl) { mutableStateOf(false) }

    // X-Ray state
    var xrayLoading by remember { mutableStateOf(false) }
    var xrayResult by remember { mutableStateOf<XRayResult?>(null) }
    var selectedXRayActor by remember { mutableStateOf<ActorProfile?>(null) }
    var actorBioLoading by remember { mutableStateOf(false) }

    // Zero-latency in-pipeline audio boost & live A/V sync offset (replaces OS LoudnessEnhancer AudioEffect)
    val gainProcessor = remember { ZeroLatencyGainAudioProcessor(appearance.audioBoostDb) }
    var audioSyncOffsetMs by remember(currentUrl) { mutableLongStateOf(0L) }
    val audioSyncOffsetRef = remember { AtomicLong(0L) }
    LaunchedEffect(currentUrl, audioSyncOffsetMs) {
        audioSyncOffsetRef.set(audioSyncOffsetMs)
    }

    val rootFocusRequester = remember { FocusRequester() }
    val playPauseFocusRequester = remember { FocusRequester() }
    val tracksDrawerFocusRequester = remember { FocusRequester() }
    val sourcesDrawerFocusRequester = remember { FocusRequester() }
    val xrayDrawerFocusRequester = remember { FocusRequester() }
    val skipSegmentFocusRequester = remember { FocusRequester() }
    val upNextFocusRequester = remember { FocusRequester() }
    val retryFocusRequester = remember { FocusRequester() }

    val speeds = remember { listOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f) }
    val aspectLabels = remember { listOf("Fit", "Zoom", "Fill") }
    val resizeModes = remember {
        listOf(
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
        )
    }

    val supportsXRay = !request.isLive && request.mediaType != "sports" && request.mediaType != "channel" && request.mediaType != "wetube"

    val playerDisposedRef = remember { AtomicBoolean(false) }

    val (player, pinnedHttpFactory) = remember {
        // Free home-screen poster bitmaps from Coil memory cache while fullscreen video plays
        // so 4K/REMUX ExoPlayer buffers and MediaCodec have maximum RAM headroom on TV devices.
        runCatching { Coil.imageLoader(context).memoryCache?.clear() }

        val videoMimes = setOf(
            MimeTypes.VIDEO_H264,
            MimeTypes.VIDEO_H265,
            MimeTypes.VIDEO_VP9,
            MimeTypes.VIDEO_AV1,
            MimeTypes.VIDEO_DOLBY_VISION,
        )
        val softwarePrefixes = listOf("omx.google.", "c2.android.", "c2.google.", "omx.ffmpeg.")
        val codecSelector = MediaCodecSelector { mimeType, requiresSecureDecoder, requiresTunnelingDecoder ->
            if (mimeType == MimeTypes.VIDEO_DOLBY_VISION && preferHevcOverDvRef.get()) {
                return@MediaCodecSelector emptyList()
            }
            val defaultDecoders = MediaCodecSelector.DEFAULT.getDecoderInfos(
                mimeType,
                requiresSecureDecoder,
                requiresTunnelingDecoder,
            )
            if (mimeType in videoMimes && defaultDecoders.size > 1) {
                val hardware = defaultDecoders.filterNot { info ->
                    val n = info.name.lowercase(Locale.US)
                    softwarePrefixes.any { n.startsWith(it) }
                }
                if (hardware.isNotEmpty()) {
                    return@MediaCodecSelector (hardware + defaultDecoders).distinctBy { it.name }
                }
            }
            defaultDecoders
        }
        val renderersFactory = CitadelRenderersFactory(
            context = context,
            audioSyncEngine = audioSyncEngine,
            gainProcessor = gainProcessor,
            audioDelayMsProvider = { audioSyncOffsetRef.get() },
        )
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
            .setEnableDecoderFallback(true)
            .setMediaCodecSelector(codecSelector)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()
        val maxHeapMb = (Runtime.getRuntime().maxMemory() / (1024L * 1024L)).toInt()
        val vodTargetBufferBytes = when {
            maxHeapMb <= 256 -> 28 * 1024 * 1024
            maxHeapMb <= 384 -> 40 * 1024 * 1024
            else -> 56 * 1024 * 1024
        }
        val loadControl = if (request.isLive) {
            DefaultLoadControl.Builder()
                .setBufferDurationsMs(2_500, 15_000, 1_000, 1_500)
                .build()
        } else {
            DefaultLoadControl.Builder()
                .setAllocator(DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE))
                .setBufferDurationsMs(8_000, 20_000, 1_500, 3_000)
                .setTargetBufferBytes(vodTargetBufferBytes)
                .setPrioritizeTimeOverSizeThresholds(false)
                .build()
        }
        val httpFactory = OkHttpDataSource.Factory(SharedPlaybackOkHttpClient)
            .setUserAgent("Mozilla/5.0 (Linux; Android 13; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        val retryPolicy = object : DefaultLoadErrorHandlingPolicy() {
            override fun getMinimumLoadableRetryCount(dataType: Int): Int =
                if (request.isLive) 8 else 4

            override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
                val maxRetries = if (request.isLive) 8 else 4
                if (loadErrorInfo.errorCount <= maxRetries) {
                    val ex = loadErrorInfo.exception
                    if (ex is HttpDataSource.InvalidResponseCodeException &&
                        ex.responseCode in setOf(403, 404, 410, 451)
                    ) {
                        return C.TIME_UNSET
                    }
                    var cause: Throwable? = ex
                    var depth = 0
                    while (cause != null && depth < 8) {
                        if (cause is UnknownHostException ||
                            cause is SocketTimeoutException ||
                            cause is ConnectException ||
                            cause is EOFException ||
                            cause is HttpDataSource.HttpDataSourceException
                        ) {
                            return (loadErrorInfo.errorCount * 1000L).coerceAtMost(4_000L)
                        }
                        cause = cause.cause
                        depth++
                    }
                }
                return super.getRetryDelayMsFor(loadErrorInfo)
            }
        }
        val baseExtractorsFactory = DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
        val extractorsFactory = Dv7HevcExtractorsFactory(
            delegate = baseExtractorsFactory,
            stripDv7ToHevc = { !nativeDv7Supported || preferHevcOverDvRef.get() },
            forceStripAllDv = { preferHevcOverDvRef.get() },
        )
        val pinnedFactory = RedirectPinningDataSourceFactory(httpFactory)
        val mediaSourceFactory = DefaultMediaSourceFactory(context, extractorsFactory)
            .setDataSourceFactory(pinnedFactory)
            .setLoadErrorHandlingPolicy(retryPolicy)
        val exo = ExoPlayer.Builder(context, renderersFactory)
            .setMediaSourceFactory(mediaSourceFactory)
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setLoadControl(loadControl)
            .build()
        exo to pinnedFactory
    }

    fun buildMediaItem(url: String, lowLatency: Boolean = liveLowLatency): MediaItem {
        val builder = MediaItem.Builder().setUri(Uri.parse(url))
        if (request.isLive) {
            val liveCfg = if (lowLatency) {
                MediaItem.LiveConfiguration.Builder()
                    .setTargetOffsetMs(1_500L)
                    .setMinOffsetMs(500L)
                    .setMaxOffsetMs(3_500L)
                    .setMinPlaybackSpeed(0.97f)
                    .setMaxPlaybackSpeed(1.20f)
                    .build()
            } else {
                MediaItem.LiveConfiguration.Builder()
                    .setTargetOffsetMs(4_000L)
                    .setMinOffsetMs(1_500L)
                    .setMaxOffsetMs(9_000L)
                    .setMinPlaybackSpeed(0.97f)
                    .setMaxPlaybackSpeed(1.10f)
                    .build()
            }
            builder.setLiveConfiguration(liveCfg)
        }
        return builder.build()
    }

    fun tryFailoverToNextStream(reasonPrefix: String, isDnsFailure: Boolean = false): Boolean {
        if (triedUrls.size >= 6) return false
        val remuxRe = Regex("\\bremux\\b", RegexOption.IGNORE_CASE)
        fun isLargeRemux(s: ResolvedStream): Boolean =
            remuxRe.containsMatchIn("${s.rawTitle} ${s.subtitle.orEmpty()}") || (s.badges.sizeGb ?: 0.0) >= 25.0

        val streamByUrl = currentRequest.streams.mapNotNull { s ->
            s.url?.let { it to s }
        }.toMap()
        val candidates = currentRequest.streams
            .mapNotNull { it.url?.takeIf { u -> u.startsWith("http://", true) || u.startsWith("https://", true) } }
            .filter { it !in triedUrls }
        val failedRemuxCount = triedUrls.count { u -> streamByUrl[u]?.let(::isLargeRemux) == true }
        val preferredPool = if (!isDnsFailure && failedRemuxCount >= 2) {
            candidates.filter { u -> streamByUrl[u]?.let(::isLargeRemux) != true }.ifEmpty { candidates }
        } else {
            candidates
        }
        val curHost = runCatching { URI(currentUrl).host?.lowercase() }.getOrNull()
        val nextUrl = if (isDnsFailure && !curHost.isNullOrBlank()) {
            preferredPool.firstOrNull { u ->
                val h = runCatching { URI(u).host?.lowercase() }.getOrNull()
                !h.isNullOrBlank() && h != curHost
            } ?: preferredPool.firstOrNull()
        } else {
            preferredPool.firstOrNull()
        } ?: return false

        if (posMs > 5_000L) resumeOverrideMs = posMs
        val nextAttempt = triedUrls.size + 1
        triedUrls = triedUrls + nextUrl
        liveReconnectAttempts = 0
        vodReconnectAttempts = 0
        connectingNote = "$reasonPrefix ($nextAttempt/6)..."
        errorMsg = null
        isBuffering = true
        hasRenderedFirstFrame = false
        forceHevcFallback = false
        limitAudioTo51 = false
        player.stop()
        currentUrl = nextUrl
        return true
    }

    fun scheduleVodSeek(deltaMs: Long, fromScrubBar: Boolean = false) {
        val now = System.currentTimeMillis()
        val basePos = when {
            pendingSeekTargetMs >= 0L -> pendingSeekTargetMs
            fromScrubBar && scrubMs >= 0L -> scrubMs
            now < seekHoldUntilMs -> posMs
            else -> player.currentPosition.coerceAtLeast(0L)
        }
        val maxPos = if (durMs > 0L) durMs else Long.MAX_VALUE
        val target = (basePos + deltaMs).coerceIn(0L, maxPos)
        pendingSeekTargetMs = target
        seekHoldUntilMs = now + 2_500L
        posMs = target
        if (fromScrubBar) {
            scrubMs = target
        } else {
            val deltaSec = (deltaMs / 1000L).toInt()
            quickSeekDeltaSec = if (quickSeekVisible) quickSeekDeltaSec + deltaSec else deltaSec
            quickSeekVisible = true
            lastQuickSeekMs = now
        }
        lastInteractionMs = now
        seekCommitJob?.cancel()
        seekCommitJob = scope.launch {
            delay(120L)
            if (playerDisposedRef.get()) return@launch
            val finalTarget = if (pendingSeekTargetMs >= 0L) pendingSeekTargetMs else target
            seekHoldUntilMs = System.currentTimeMillis() + 2_500L
            pendingSeekTargetMs = -1L
            runCatching { player.seekTo(finalTarget) }
        }
    }

    fun jumpToLiveEdge(forceReconnect: Boolean = false) {
        val tl = player.currentTimeline
        val hasWindow = !tl.isEmpty && player.currentMediaItemIndex in 0 until tl.windowCount
        val winDur = if (hasWindow) {
            tl.getWindow(player.currentMediaItemIndex, timelineWindow)
            val d = timelineWindow.durationMs
            if (d != C.TIME_UNSET && d > 0L) d else durMs
        } else {
            durMs
        }
        val canSeek = hasWindow && timelineWindow.isSeekable && winDur > 2_000L
        val edgeMarginMs = if (liveLowLatency) 800L else 2_000L
        if (!forceReconnect && canSeek) {
            val target = (winDur - edgeMarginMs).coerceAtLeast(0L)
            val cur = player.currentPosition.coerceAtLeast(0L)
            if (target > cur + 500L) {
                val jumpedSec = ((target - cur) / 1000L).coerceAtLeast(1L)
                player.seekTo(target)
                posMs = target
                liveBehindSec = ((winDur - target).coerceAtLeast(0L) / 1000L)
                player.play()
                skipToast = "Pushed +${jumpedSec}s to live edge"
            } else {
                player.play()
                skipToast = if (liveLowLatency) {
                    "At live edge (Low Latency)"
                } else {
                    "At live edge · try Low Latency to push closer"
                }
            }
        } else {
            player.setMediaItem(buildMediaItem(currentUrl, liveLowLatency))
            player.prepare()
            player.play()
            skipToast = "Reconnected to live edge"
        }
    }

    fun seekLiveBy(deltaMs: Long) {
        val tl = player.currentTimeline
        val hasWindow = !tl.isEmpty && player.currentMediaItemIndex in 0 until tl.windowCount
        val winDur = if (hasWindow) {
            tl.getWindow(player.currentMediaItemIndex, timelineWindow)
            val d = timelineWindow.durationMs
            if (d != C.TIME_UNSET && d > 0L) d else durMs
        } else {
            durMs
        }
        val canSeek = hasWindow && timelineWindow.isSeekable && winDur > 2_000L
        if (!canSeek) {
            skipToast = "Live stream has no seek window · try 1.1x or Low Latency"
            return
        }
        val edgeMarginMs = if (liveLowLatency) 500L else 1_500L
        val maxPos = (winDur - edgeMarginMs).coerceAtLeast(0L)
        val nextPos = (player.currentPosition + deltaMs).coerceIn(0L, maxPos)
        player.seekTo(nextPos)
        posMs = nextPos
        liveWindowDurationMs = winDur
        liveSeekable = true
        liveBehindSec = ((winDur - nextPos).coerceAtLeast(0L) / 1000L)
        val deltaSec = (deltaMs / 1000L).toInt()
        quickSeekDeltaSec = if (quickSeekVisible) quickSeekDeltaSec + deltaSec else deltaSec
        quickSeekVisible = true
        lastQuickSeekMs = System.currentTimeMillis()
    }

    fun refreshTrackLists(tracks: Tracks) {
        val forcedRe = Regex("\\b(forced|signs\\s*(?:&|and|/)?\\s*songs|signs|songs)\\b", RegexOption.IGNORE_CASE)
        val aList = mutableListOf<TrackChoice>()
        val sList = mutableListOf(
            TrackChoice(
                id = "off",
                label = "Off",
                lang = "off",
                groupIndex = -1,
                trackIndex = -1,
                selected = !tracks.groups.any { it.type == C.TRACK_TYPE_TEXT && it.isSelected },
                isOff = true,
            ),
        )
        tracks.groups.forEachIndexed { gIdx, group ->
            for (tIdx in 0 until group.length) {
                val fmt = group.getTrackFormat(tIdx)
                val label = listOfNotNull(
                    fmt.label,
                    fmt.language?.uppercase(),
                    fmt.sampleMimeType?.substringAfter('/'),
                ).joinToString(" · ").ifBlank { "Track ${tIdx + 1}" }
                val lang = fmt.language.orEmpty()
                if (group.type == C.TRACK_TYPE_AUDIO) {
                    aList.add(TrackChoice("a-$gIdx-$tIdx", label, lang, gIdx, tIdx, group.isTrackSelected(tIdx)))
                } else if (group.type == C.TRACK_TYPE_TEXT) {
                    val isForced = forcedRe.containsMatchIn(label)
                    sList.add(TrackChoice("s-$gIdx-$tIdx", label, lang, gIdx, tIdx, group.isTrackSelected(tIdx), isExternal = false, isForced = isForced))
                }
            }
        }
        audioChoices = aList
        subChoices = sList

        // Auto-enable preferred embedded subtitles (100% frame-synced). External addon subtitles run as a sidecar overlay.
        // CRITICAL: Never let ExoPlayer default to a wrong-language embedded track (e.g. Spanish when English is selected).
        // On anime content with an external animeSubtitleSource configured (default: AnimeTosho), hold off on embedded
        // subs so the external anime subtitle auto-selects instead (embedded is used only as fallback if none load).
        val preferExternalForAnime = currentRequest.isAnime && !currentAppearance.animeSubtitleSource.equals("embedded", ignoreCase = true)
        if (!userManuallyPickedSub && activeExternalSub == null && appearance.subtitlesEnabledByDefault && appearance.preferredSubLang != "off") {
            val matching = sList.filter { !it.isOff && matchesLang(it.lang, it.label, appearance.preferredSubLang) }
            val preferredSub = matching.firstOrNull { !it.isForced }
                ?: matching.firstOrNull()
            if (preferExternalForAnime && (!autoExternalAttempted || currentRequest.externalSubsLoading)) {
                if (sList.any { !it.isOff && it.selected }) {
                    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                        .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                        .build()
                }
            } else if (preferredSub != null) {
                if (!autoSubApplied || !preferredSub.selected) {
                    autoSubApplied = true
                    val grp = tracks.groups.getOrNull(preferredSub.groupIndex)?.mediaTrackGroup
                    if (grp != null) {
                        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                            .setOverrideForType(TrackSelectionOverride(grp, preferredSub.trackIndex))
                            .build()
                    }
                }
            } else if (sList.any { !it.isOff && it.selected }) {
                // Embedded tracks exist, but NONE match the user's preferred language — disable embedded text
                // so wrong-language captions never render and external addon subtitles (e.g. SubSense) take over.
                player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
            }
        }
    }

    fun selectExternalSubtitle(sub: ExternalSubtitleTrack, manual: Boolean) {
        sidecarLoadJob?.cancel()
        if (manual) {
            userManuallyPickedSub = true
        }
        sidecarLoading = true
        sidecarLoadJob = scope.launch {
            val cues = SidecarSubtitleEngine.fetchSidecarSubtitles(sub.url, workerBaseUrl)
            sidecarLoading = false
            if (cues.isEmpty()) {
                failedExternalSubUrls = failedExternalSubUrls + sub.url
                if (manual) {
                    skipToast = "Subtitle unavailable — removed from list"
                }
                return@launch
            }
            activeExternalSub = sub
            sidecarCues = cues
            sidecarOffsetMs = 0L
            sidecarAutoSynced = false
            sidecarSyncMethod = "Listening to dialogue..."
            sidecarAutoSync.reset()
            audioSyncEngine.reset()
            sidecarSyncTrigger++
            sidecarSpeedScale = sidecarAutoSync.detectFpsScale(cues, player.duration.coerceAtLeast(0L))
            // Keep a SAME-language embedded text track silently active in ExoPlayer (View.GONE on PlayerView)
            // so onCues() can cross-correlate and auto-sync external subtitle timing automatically.
            // If only wrong-language embedded tracks exist (e.g. Spanish vs English), keep text disabled
            // and let AudioSubtitleSyncEngine sync via PCM dialogue instead.
            val refSub = subChoices.firstOrNull {
                !it.isOff && !it.isForced && matchesLang(it.lang, it.label, sub.lang)
            }
            if (refSub != null) {
                val grp = player.currentTracks.groups.getOrNull(refSub.groupIndex)?.mediaTrackGroup
                if (grp != null) {
                    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        .setOverrideForType(TrackSelectionOverride(grp, refSub.trackIndex))
                        .build()
                }
            } else {
                player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build()
            }
            if (manual) {
                skipToast = "Subtitles: ${sub.label} (${cues.size} lines)"
            }
        }
    }

    fun wakeControls() {
        controlsVisible = true
        lastInteractionMs = System.currentTimeMillis()
    }

    fun launchXRay() {
        showXRayDrawer = true
        showTracksDrawer = false
        showSourcesDrawer = false
        selectedXRayActor = null
        xrayLoading = true
        val curPosMs = player.currentPosition.coerceAtLeast(0L)
        val sec = (curPosMs / 1000L).toInt().coerceAtLeast(0)
        val vw = player.videoSize.width
        val vh = player.videoSize.height
        scope.launch {
            // Capture directly from GPU surface BEFORE pausing so PixelCopy grabs the live rendered frame.
            var bmp = capturePlayerViewFrame(playerViewRef, vw, vh, 960)
            player.pause()
            if (bmp == null) {
                bmp = extractVideoFrame(currentUrl, curPosMs)
            }
            val b64 = bmp?.let { bitmapToBase64Jpeg(it) }
            xrayResult = onAnalyzeXRay(sec, b64)
            xrayLoading = false
        }
    }

    LaunchedEffect(appearance.audioBoostDb) {
        gainProcessor.boostDb = appearance.audioBoostDb
    }

    fun updateVideoFormatBadge() {
        val vf = player.videoFormat ?: return
        val w = maxOf(vf.width, player.videoSize.width)
        val h = maxOf(vf.height, player.videoSize.height)
        val resLabel = when {
            w >= 3200 || h >= 2000 -> "4K"
            w >= 1800 || h >= 1000 -> "1080p"
            w >= 1200 || h >= 700 -> "720p"
            h > 0 -> "${h}p"
            else -> null
        }
        val transfer = vf.colorInfo?.colorTransfer
        val isDv = vf.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION
        val isPq = transfer == C.COLOR_TRANSFER_ST2084
        val isHlg = transfer == C.COLOR_TRANSFER_HLG
        val rangeLabel = when {
            isDv -> "Dolby Vision"
            isPq -> "HDR10"
            isHlg -> "HLG"
            else -> "SDR"
        }
        activeVideoBadge = listOfNotNull(resLabel, rangeLabel).joinToString(" · ").takeIf { it.isNotBlank() }
    }

    LaunchedEffect(currentUrl, liveLowLatency, forceHevcFallback, limitAudioTo51) {
        reconnectJob?.cancel()
        reconnectJob = null
        errorMsg = null
        isBuffering = true
        hasRenderedFirstFrame = false
        autoSubApplied = false
        autoExternalAttempted = false
        val streamMetaText = "${latestActiveStreamMeta?.rawTitle.orEmpty()} ${latestActiveStreamMeta?.subtitle.orEmpty()} $currentUrl"
        isRemuxOrDvP7Ref.set(
            Regex("dv[.\\s_-]?p7|profile[.\\s_-]?7|\\bremux\\b", RegexOption.IGNORE_CASE).containsMatchIn(streamMetaText),
        )
        preferHevcOverDvRef.set(forceHevcFallback)
        // Start with embedded TEXT disabled so ExoPlayer never eagerly selects a wrong-language embedded
        // subtitle (e.g. Spanish) before refreshTrackLists() checks for a preferred-language match.
        val params = player.trackSelectionParameters.buildUpon().apply {
            if (limitAudioTo51) {
                setMaxAudioChannelCount(6)
            }
            if (appearance.preferredAudioLang.isNotBlank() && appearance.preferredAudioLang != "und") {
                setPreferredAudioLanguage(appearance.preferredAudioLang)
            }
            clearOverridesOfType(C.TRACK_TYPE_TEXT)
            setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            if (appearance.subtitlesEnabledByDefault && appearance.preferredSubLang.isNotBlank() && appearance.preferredSubLang != "off") {
                setPreferredTextLanguage(appearance.preferredSubLang)
            }
        }.build()
        player.trackSelectionParameters = params
        player.setMediaItem(buildMediaItem(currentUrl, liveLowLatency))
        if (!currentRequest.isLive && resumeOverrideMs > 5_000L) {
            player.seekTo(resumeOverrideMs)
        }
        player.playWhenReady = true
        player.prepare()
    }

    val latestSubChoices by rememberUpdatedState(subChoices)
    val latestExternalSubsLoading by rememberUpdatedState(request.externalSubsLoading)
    val autoExternalInFlightRef = remember(currentUrl) { AtomicBoolean(false) }

    // Auto-select an external addon subtitle via sidecar overlay when:
    // 1) The stream has no matching embedded subtitle track (e.g. MP4/HLS or foreign-only embedded subs), OR
    // 2) This is anime content and the user configured a preferred external anime source (default: AnimeTosho).
    // IMPORTANT: Never include `autoExternalAttempted`, `activeExternalSub`, or volatile `subChoices` in
    // the LaunchedEffect keys — mutating them would cancel the in-flight subtitle download coroutine!
    LaunchedEffect(
        currentUrl,
        request.externalSubtitles,
        request.externalSubsLoading,
        request.isAnime,
        appearance.animeSubtitleSource,
        hasRenderedFirstFrame,
    ) {
        if (request.isLive || !hasRenderedFirstFrame || userManuallyPickedSub || activeExternalSub != null || autoExternalAttempted) {
            return@LaunchedEffect
        }
        if (!appearance.subtitlesEnabledByDefault || appearance.preferredSubLang == "off") {
            return@LaunchedEffect
        }
        val animeSrc = appearance.animeSubtitleSource.lowercase().trim()
        val preferExternalForAnime = request.isAnime && animeSrc != "embedded"
        if (request.externalSubtitles.isEmpty()) {
            // If anime external subtitle fetch finished with 0 results, fall back to embedded preferred track.
            if (preferExternalForAnime && !request.externalSubsLoading) {
                autoExternalAttempted = true
                refreshTrackLists(player.currentTracks)
            }
            return@LaunchedEffect
        }
        if (!autoExternalInFlightRef.compareAndSet(false, true)) return@LaunchedEffect
        try {
            delay(350L)
            if (userManuallyPickedSub || activeExternalSub != null) return@LaunchedEffect
            val hasEmbeddedMatch = latestSubChoices.any {
                !it.isOff && !it.isForced && matchesLang(it.lang, it.label, appearance.preferredSubLang)
            }
            if (hasEmbeddedMatch && !preferExternalForAnime) return@LaunchedEffect

            // STRICT language match + skip binary bitmap formats ([PGS]/[SUP]/[VOBSUB]) client-side too.
            val forcedRe = Regex("\\b(forced|signs\\s*(?:&|and|/)?\\s*songs|signs|songs)\\b", RegexOption.IGNORE_CASE)
            val bitmapRe = Regex("\\[(?:pgs|sup|vobsub|dvdsub|dvb|bitmap)\\]|\\.(?:sup|idx)(?:\\.(?:xz|gz))?(?:\\?|$)", RegexOption.IGNORE_CASE)
            val matchingExt = request.externalSubtitles.filter {
                matchesLang(it.lang, it.label, appearance.preferredSubLang) &&
                    !bitmapRe.containsMatchIn("${it.label} ${it.url}")
            }
            if (matchingExt.isEmpty()) {
                if (!latestExternalSubsLoading) {
                    autoExternalAttempted = true
                    if (preferExternalForAnime) refreshTrackLists(player.currentTracks)
                }
                return@LaunchedEffect
            }
            fun matchesAnimeSource(label: String): Boolean = when (animeSrc) {
                "animetosho" -> Regex("\\banimetosho\\b", RegexOption.IGNORE_CASE).containsMatchIn(label)
                "subsense" -> Regex("\\bsubsense\\b", RegexOption.IGNORE_CASE).containsMatchIn(label)
                "subdl" -> Regex("\\bsubdl\\b", RegexOption.IGNORE_CASE).containsMatchIn(label)
                "opensubtitles" -> Regex("\\bopensubtitles\\b", RegexOption.IGNORE_CASE).containsMatchIn(label)
                else -> false
            }
            val orderedCandidates = if (preferExternalForAnime) {
                val fullOnly = matchingExt.filter { !forcedRe.containsMatchIn(it.label) }
                val forcedOnly = matchingExt.filter { forcedRe.containsMatchIn(it.label) }
                val sourceFull = fullOnly.filter { matchesAnimeSource(it.label) }
                val otherFull = fullOnly.filterNot { matchesAnimeSource(it.label) }
                val sourceForced = forcedOnly.filter { matchesAnimeSource(it.label) }
                val otherForced = forcedOnly.filterNot { matchesAnimeSource(it.label) }
                (sourceFull + otherFull + sourceForced + otherForced).distinctBy { it.url }
            } else {
                matchingExt.filter { !forcedRe.containsMatchIn(it.label) }.ifEmpty { matchingExt }
            }

            var loadedAny = false
            for (candidate in orderedCandidates.take(8)) {
                val cues = SidecarSubtitleEngine.fetchSidecarSubtitles(candidate.url, workerBaseUrl)
                if (cues.isEmpty()) {
                    failedExternalSubUrls = failedExternalSubUrls + candidate.url
                    continue
                }
                if (cues.isNotEmpty()) {
                    if (!userManuallyPickedSub && activeExternalSub == null) {
                        activeExternalSub = candidate
                        sidecarCues = cues
                        sidecarOffsetMs = 0L
                        sidecarAutoSynced = false
                        sidecarSyncMethod = "Listening to dialogue..."
                        sidecarAutoSync.reset()
                        audioSyncEngine.reset()
                        sidecarSyncTrigger++
                        sidecarSpeedScale = sidecarAutoSync.detectFpsScale(cues, player.duration.coerceAtLeast(0L))
                        // Keep embedded text disabled while external sidecar runs
                        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                            .clearOverridesOfType(C.TRACK_TYPE_TEXT)
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                            .build()
                        skipToast = if (preferExternalForAnime && matchesAnimeSource(candidate.label)) {
                            "Anime Subtitles (${animeSrc.replaceFirstChar { it.uppercase() }}): ${candidate.label}"
                        } else {
                            "Subtitles: ${candidate.label}"
                        }
                        loadedAny = true
                    }
                    break
                }
            }
            // Mark attempted ONLY after the fetch loop finishes normally (never before, so cancellation cannot strand subs Off).
            autoExternalAttempted = true
            if (!loadedAny && preferExternalForAnime && !userManuallyPickedSub && activeExternalSub == null) {
                refreshTrackLists(player.currentTracks)
            }
        } finally {
            autoExternalInFlightRef.set(false)
        }
    }

    // Built-in PCM Audio-to-Subtitle Auto-Sync loop (works even on streams with ZERO embedded subtitles).
    LaunchedEffect(currentUrl, activeExternalSub, sidecarCues, sidecarAutoSynced, sidecarSyncMethod, sidecarSpeedScale, sidecarSyncTrigger) {
        if (request.isLive || activeExternalSub == null || sidecarCues.isEmpty() || sidecarAutoSynced || sidecarSyncMethod == "Manual") {
            audioSyncEngine.isEnabled = false
            return@LaunchedEffect
        }
        audioSyncEngine.isEnabled = true
        if (sidecarSyncMethod == null) {
            sidecarSyncMethod = "Listening to dialogue..."
        }
        try {
            delay(16_000L)
            while (!playerDisposedRef.get() && !sidecarAutoSynced && activeExternalSub != null) {
                val res = withContext(Dispatchers.Default) {
                    runCatching { audioSyncEngine.analyzeOffset(sidecarCues, sidecarSpeedScale) }.getOrNull()
                }
                if (res != null && res.locked) {
                    sidecarAutoSynced = true
                    audioSyncEngine.isEnabled = false
                    sidecarSyncMethod = "Audio Auto-Synced"
                    if (kotlin.math.abs(res.offsetMs) >= 200L) {
                        sidecarOffsetMs = res.offsetMs
                        skipToast = "Audio Auto-Synced subtitles (${formatSubtitleOffset(res.offsetMs)})"
                    } else {
                        skipToast = "Subtitles verified in sync"
                    }
                    break
                }
                delay(5_000L)
            }
        } finally {
            audioSyncEngine.isEnabled = false
        }
    }

    // Push active sidecar cues into the sibling SubtitleView every 100ms (zero buffer reload).
    LaunchedEffect(activeExternalSub, sidecarCues, sidecarOffsetMs, sidecarSpeedScale, player) {
        if (activeExternalSub == null || sidecarCues.isEmpty()) {
            sidecarSubtitleViewRef?.setCues(emptyList())
            return@LaunchedEffect
        }
        while (!playerDisposedRef.get()) {
            val cur = runCatching { player.currentPosition.coerceAtLeast(0L) }.getOrDefault(posMs)
            val cues = SidecarSubtitleEngine.activeCuesAt(sidecarCues, cur, sidecarOffsetMs, sidecarSpeedScale)
            runCatching { sidecarSubtitleViewRef?.setCues(cues) }
            delay(100L)
        }
    }

    // Startup stall watchdog: gives 4K REMUXes time to start, never fires on a loaded/playing stream,
    // and only escalates when the stream is genuinely stuck in buffering with zero playback progress.
    LaunchedEffect(currentUrl, forceHevcFallback, limitAudioTo51, hasRenderedFirstFrame, errorMsg) {
        if (hasRenderedFirstFrame || errorMsg != null) return@LaunchedEffect
        val startPos = player.currentPosition.coerceAtLeast(0L)
        fun isAlreadyPlayingOrLoaded(): Boolean {
            if (hasRenderedFirstFrame || errorMsg != null) return true
            val st = player.playbackState
            val posNow = player.currentPosition.coerceAtLeast(0L)
            if (player.isPlaying || st == Player.STATE_READY || posNow > startPos + 1_000L || (player.videoSize.width > 0 && !isBuffering)) {
                hasRenderedFirstFrame = true
                isBuffering = false
                return true
            }
            return false
        }
        delay(16_000L)
        if (isAlreadyPlayingOrLoaded()) return@LaunchedEffect
        if (player.bufferedPosition > player.currentPosition + 500L && player.playbackState == Player.STATE_BUFFERING) {
            delay(6_000L)
        }
        if (isAlreadyPlayingOrLoaded()) return@LaunchedEffect
        when {
            !forceHevcFallback && !currentRequest.isLive -> {
                connectingNote = "Switching video decoder to HDR10/HEVC..."
                forceHevcFallback = true
            }
            else -> {
                player.stop()
                if (!tryFailoverToNextStream("Stream timed out — trying backup stream")) {
                    isBuffering = false
                    errorMsg = "Stream timed out while connecting. Switch to another source or retry."
                    controlsVisible = true
                }
            }
        }
    }

    // On-demand MediaMetadataRetriever (Tier 1 thumbnail engine).
    // Skip for live/HLS/large (>= 10 GB) REMUX files and never open a competing connection unless user scrubs.
    LaunchedEffect(currentUrl, isScrubFocused, hasRenderedFirstFrame) {
        val isLargeOrRemux = isRemuxOrDvP7Ref.get() || (activeStreamMeta?.badges?.sizeGb ?: 0.0) >= 10.0
        if (request.isLive || !currentUrl.startsWith("http") || currentUrl.contains(".m3u8", true) || isLargeOrRemux) {
            retrieverReady = false
            retrieverFailed = true
            return@LaunchedEffect
        }
        if (retrieverReady || retrieverFailed || !hasRenderedFirstFrame || !isScrubFocused) return@LaunchedEffect
        retrieverReady = false
        retrieverFailed = false
        val created = withContext(Dispatchers.IO) {
            var r: MediaMetadataRetriever? = null
            try {
                r = MediaMetadataRetriever()
                r.setDataSource(currentUrl, hashMapOf("User-Agent" to "Mozilla/5.0"))
                r
            } catch (_: Throwable) {
                runCatching { r?.release() }
                null
            }
        }
        if (created != null) {
            retrieverRef = created
            retrieverReady = true
        } else {
            retrieverFailed = true
        }
    }

    DisposableEffect(currentUrl) {
        onDispose {
            val r = retrieverRef
            retrieverRef = null
            if (r != null) {
                runCatching { r.release() }
            }
        }
    }

    // Grab real video frame for thumbnail scrub bubble (Tier 1 retriever -> Tier 2 live ExoPlayer PixelCopy).
    LaunchedEffect(scrubMs, retrieverReady, retrieverFailed, isScrubFocused) {
        if (!isScrubFocused || scrubMs < 0L || request.isLive) {
            scrubLoading = false
            return@LaunchedEffect
        }
        val bucket = (scrubMs / 10_000L) * 10_000L
        val hit = thumbCache.get(bucket)
        if (hit != null) {
            scrubThumb = hit
            scrubLoading = false
            return@LaunchedEffect
        }
        if (retrieverReady && retrieverRef != null) {
            delay(150L)
            scrubLoading = true
            val bmp = withContext(Dispatchers.IO) {
                retrieverMutex.withLock {
                    val r = retrieverRef ?: return@withLock null
                    runCatching {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                            r.getScaledFrameAtTime(bucket * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 320, 180)
                                ?: r.getScaledFrameAtTime(bucket * 1000L, MediaMetadataRetriever.OPTION_PREVIOUS_SYNC, 320, 180)
                        } else {
                            r.getFrameAtTime(bucket * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let { raw ->
                                val h = ((raw.height.toFloat() / raw.width.coerceAtLeast(1)) * 320).toInt().coerceIn(120, 240)
                                Bitmap.createScaledBitmap(raw, 320, h, true)
                            }
                        }
                    }.getOrNull()
                }
            }
            if (bmp != null) {
                thumbCache.put(bucket, bmp)
                scrubThumb = bmp
            } else {
                retrieverFailed = true
            }
            scrubLoading = false
        } else if (retrieverFailed) {
            // Tier 2: Capture live frame non-destructively after ExoPlayer lands on the sought position (never pause).
            delay(300L)
            scrubLoading = true
            repeat(10) {
                delay(60L)
                if (player.playbackState == Player.STATE_READY) return@repeat
            }
            val liveBmp = capturePlayerViewFrame(playerViewRef, player.videoSize.width, player.videoSize.height, 320)
            if (liveBmp != null) {
                thumbCache.put(bucket, liveBmp)
                scrubThumb = liveBmp
            }
            scrubLoading = false
        }
    }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onRenderedFirstFrame() {
                hasRenderedFirstFrame = true
                isBuffering = false
                updateVideoFormatBadge()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                isBuffering = playbackState == Player.STATE_BUFFERING
                if (playbackState == Player.STATE_READY) {
                    if (player.videoSize.width > 0 || player.isPlaying) {
                        hasRenderedFirstFrame = true
                    }
                }
                if (playbackState == Player.STATE_ENDED && !currentRequest.isLive) {
                    if (!autoMarkedWatched) {
                        autoMarkedWatched = true
                        currentOnMarkWatched()
                    }
                    if (currentAppearance.autoPlayNextEpisode && currentRequest.nextEpisode != null && !upNextDismissed && !transitioningToNext) {
                        transitioningToNext = true
                        upNextFloatingVisible = false
                        currentOnPlayNext()
                    } else if (!transitioningToNext) {
                        onProgressSave(0, (player.duration / 1000L).toInt().coerceAtLeast(0))
                    }
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
                if (!playing && !currentRequest.isLive && !transitioningToNext && hasRenderedFirstFrame) {
                    val posSec = (player.currentPosition / 1000L).toInt().coerceAtLeast(0)
                    val durSec = (player.duration / 1000L).toInt().coerceAtLeast(0)
                    if (posSec > 3) {
                        onProgressSave(posSec, durSec)
                    }
                }
            }

            override fun onTracksChanged(tracks: Tracks) {
                refreshTrackLists(tracks)
                updateVideoFormatBadge()
            }

            override fun onCues(cueGroup: CueGroup) {
                if (activeExternalSub != null && !sidecarAutoSynced && sidecarSyncMethod != "Manual" && sidecarCues.isNotEmpty()) {
                    val refText = cueGroup.cues
                        .mapNotNull { it.text?.toString()?.trim() }
                        .filter { it.isNotEmpty() }
                        .joinToString(" ")
                    if (refText.isNotEmpty()) {
                        val locked = sidecarAutoSync.observeEmbeddedReference(
                            positionMs = player.currentPosition.coerceAtLeast(0L),
                            rawEmbeddedText = refText,
                            externalCues = sidecarCues,
                        )
                        if (locked != null) {
                            sidecarAutoSynced = true
                            audioSyncEngine.isEnabled = false
                            sidecarSyncMethod = "Auto-Synced"
                            if (kotlin.math.abs(locked) >= 250L) {
                                sidecarOffsetMs = locked
                                skipToast = "Auto-synced subtitles (${formatSubtitleOffset(locked)})"
                            } else {
                                skipToast = "Subtitles verified in sync"
                            }
                        }
                    }
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                fun hasCause(predicate: (Throwable) -> Boolean): Boolean {
                    var t: Throwable? = error
                    var depth = 0
                    while (t != null && depth < 8) {
                        if (predicate(t)) return true
                        t = t.cause
                        depth++
                    }
                    return false
                }
                val isDnsFailure = hasCause { it is UnknownHostException }
                val isBehindLive = error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW
                val httpStatus = run {
                    var t: Throwable? = error
                    var depth = 0
                    var code: Int? = null
                    while (t != null && depth < 8) {
                        if (t is HttpDataSource.InvalidResponseCodeException) {
                            code = t.responseCode
                            break
                        }
                        t = t.cause
                        depth++
                    }
                    code
                }
                val isPermanentHttp = httpStatus in setOf(403, 404, 410, 451)
                val isTransient = isBehindLive ||
                    error.errorCode in 2000..2008 ||
                    isDnsFailure ||
                    hasCause {
                        it is SocketTimeoutException ||
                            it is ConnectException ||
                            it is EOFException ||
                            it is HttpDataSource.HttpDataSourceException
                    }

                // 0) Reconnect live stream with backoff before giving up or burning backup streams.
                if (currentRequest.isLive && isTransient && !isPermanentHttp && liveReconnectAttempts < 3) {
                    val attempt = liveReconnectAttempts + 1
                    liveReconnectAttempts = attempt
                    connectingNote = if (isBehindLive) {
                        "Resyncing live edge..."
                    } else {
                        "Reconnecting live stream ($attempt/3)..."
                    }
                    errorMsg = null
                    isBuffering = true
                    reconnectJob?.cancel()
                    reconnectJob = scope.launch {
                        delay(if (isBehindLive) 400L else attempt * 1_500L)
                        if (playerDisposedRef.get()) return@launch
                        runCatching {
                            player.setMediaItem(buildMediaItem(currentUrl, liveLowLatency))
                            player.playWhenReady = true
                            player.prepare()
                        }
                    }
                    return
                }
                // 0b) VOD mid-playback transient IO error -> reconnect same stream at exact timestamp with fresh CDN edge.
                if (!currentRequest.isLive && hasRenderedFirstFrame && isTransient && !isPermanentHttp && vodReconnectAttempts < 2) {
                    val attempt = vodReconnectAttempts + 1
                    vodReconnectAttempts = attempt
                    val resumeAt = player.currentPosition.coerceAtLeast(posMs)
                    if (resumeAt > 3_000L) resumeOverrideMs = resumeAt
                    pinnedHttpFactory.unpin(currentUrl)
                    connectingNote = "Reconnecting stream ($attempt/2) · ${error.errorCodeName}..."
                    errorMsg = null
                    isBuffering = true
                    reconnectJob?.cancel()
                    reconnectJob = scope.launch {
                        delay(800L)
                        if (playerDisposedRef.get()) return@launch
                        runCatching {
                            player.setMediaItem(buildMediaItem(currentUrl, liveLowLatency))
                            if (resumeOverrideMs > 3_000L) {
                                player.seekTo(resumeOverrideMs)
                            }
                            player.playWhenReady = true
                            player.prepare()
                        }
                    }
                    return
                }
                // 1b) Video decoder failure (e.g. Dolby Vision Profile 7 on DV P5/P8-only TV hardware) -> HEVC fallback.
                if (!currentRequest.isLive && !forceHevcFallback && error.errorCode in 4001..4005) {
                    connectingNote = "Switching to HEVC fallback decoder..."
                    errorMsg = null
                    isBuffering = true
                    forceHevcFallback = true
                    return
                }
                // 1c) AudioTrack init/write failure (e.g. 8ch TrueHD 7.1 rejected by TV AudioTrack) -> 5.1 cap.
                if (!currentRequest.isLive && !limitAudioTo51 && error.errorCode in 5001..5003) {
                    connectingNote = "Switching audio to 5.1 compatible track..."
                    errorMsg = null
                    isBuffering = true
                    limitAudioTo51 = true
                    return
                }
                // 2) Auto-failover to the next direct HTTP stream (up to 6 attempts total).
                // On DNS failure, prefer a backup stream on a DIFFERENT host first.
                if (tryFailoverToNextStream("Source unavailable (${error.errorCodeName}) — trying backup stream", isDnsFailure)) {
                    return
                }
                val detail = if (isDnsFailure) {
                    "Connection lost (DNS lookup failed). Check your Wi-Fi or switch to another stream."
                } else {
                    val causeName = error.cause?.javaClass?.simpleName?.takeIf { it.isNotBlank() }
                    val msg = error.cause?.localizedMessage?.takeIf { it.isNotBlank() }
                        ?: error.localizedMessage?.takeIf { it.isNotBlank() }
                        ?: causeName
                    if (msg != null) "$msg (${error.errorCodeName})" else error.errorCodeName
                }
                errorMsg = detail
                controlsVisible = true
            }
        }
        player.addListener(listener)
        onDispose {
            playerDisposedRef.set(true)
            seekCommitJob?.cancel()
            seekCommitJob = null
            reconnectJob?.cancel()
            reconnectJob = null
            sidecarLoadJob?.cancel()
            sidecarLoadJob = null
            audioSyncEngine.reset(clearEnabled = true)
            pinnedHttpFactory.clear()
            runCatching { thumbCache.evictAll() }
            val posSec = runCatching { (player.currentPosition / 1000L).toInt().coerceAtLeast(0) }.getOrDefault(0)
            val durSec = runCatching { (player.duration / 1000L).toInt().coerceAtLeast(0) }.getOrDefault(0)
            if (!currentRequest.isLive && !transitioningToNext && hasRenderedFirstFrame && posSec > 3) {
                onProgressSave(posSec, durSec)
            }
            runCatching { sidecarSubtitleViewRef?.setCues(emptyList()) }
            sidecarSubtitleViewRef = null
            runCatching { playerViewRef?.player = null }
            playerViewRef = null
            runCatching { player.removeListener(listener) }
            runCatching { player.stop() }
            runCatching { player.clearVideoSurface() }
            runCatching { player.release() }
        }
    }

    LaunchedEffect(currentUrl, isPlaying, isBuffering, errorMsg, liveReconnectAttempts, vodReconnectAttempts) {
        if (isPlaying && !isBuffering && errorMsg == null && (liveReconnectAttempts > 0 || vodReconnectAttempts > 0)) {
            delay(15_000L)
            liveReconnectAttempts = 0
            vodReconnectAttempts = 0
        }
    }

    LaunchedEffect(player) {
        var tick = 0
        while (!playerDisposedRef.get()) {
            delay(500L)
            if (playerDisposedRef.get()) break
            if (reconnectJob?.isActive != true && errorMsg == null) {
                val st = player.playbackState
                if (st == Player.STATE_READY || player.isPlaying) {
                    isBuffering = false
                    if (player.isPlaying || player.videoSize.width > 0) {
                        hasRenderedFirstFrame = true
                    }
                }
            }
            val curPos = player.currentPosition.coerceAtLeast(0L)
            durMs = player.duration.coerceAtLeast(0L)
            val now = System.currentTimeMillis()
            val holdingSeek = pendingSeekTargetMs >= 0L || now < seekHoldUntilMs
            if (!holdingSeek) {
                posMs = curPos
            } else if (pendingSeekTargetMs < 0L && kotlin.math.abs(curPos - posMs) <= 3_000L) {
                seekHoldUntilMs = 0L
                posMs = curPos
            }
            clockNowMs = now
            if (currentRequest.isLive) {
                val tl = player.currentTimeline
                if (!tl.isEmpty && player.currentMediaItemIndex in 0 until tl.windowCount) {
                    tl.getWindow(player.currentMediaItemIndex, timelineWindow)
                    val wDur = if (timelineWindow.durationMs != C.TIME_UNSET && timelineWindow.durationMs > 0L) {
                        timelineWindow.durationMs
                    } else {
                        durMs
                    }
                    liveWindowDurationMs = wDur
                    liveSeekable = timelineWindow.isSeekable && wDur > 2_000L
                    liveBehindSec = if (liveSeekable) ((wDur - posMs).coerceAtLeast(0L) / 1000L) else 0L
                } else {
                    liveSeekable = false
                    liveBehindSec = 0L
                }
            }
            val posSec = posMs / 1000.0
            request.sponsorSegments.forEach { seg ->
                val key = "${seg.category}:${seg.startSec.toInt()}"
                if (key !in skippedSponsorKeys && posSec >= seg.startSec && posSec < seg.endSec - 0.5) {
                    skippedSponsorKeys = skippedSponsorKeys + key
                    player.seekTo((seg.endSec * 1000.0).toLong())
                    skipToast = "Skipped ${seg.category}"
                }
            }
            tick++
            if (tick % 20 == 0 && !currentRequest.isLive && hasRenderedFirstFrame && posMs > 3_000L && durMs > 0L) {
                onProgressSave((posMs / 1000L).toInt(), (durMs / 1000L).toInt())
            }
            if (!autoMarkedWatched && !currentRequest.isLive && durMs > 60_000L && posMs.toFloat() / durMs.toFloat() >= 0.85f) {
                autoMarkedWatched = true
                currentOnMarkWatched()
            }
            // Prefetch next episode streams & metadata with 3–5 minutes remaining
            val liveReq = currentRequest
            val liveApp = currentAppearance
            if (!prefetchTriggered && !liveReq.isLive && liveReq.nextEpisode != null && durMs > 90_000L) {
                val durSecLong = durMs / 1000L
                val posSecLong = posMs / 1000L
                val leadSec = if (durSecLong >= 1200L) {
                    (durSecLong * 12L / 100L).coerceIn(240L, 300L)
                } else {
                    (durSecLong * 25L / 100L).coerceAtLeast(120L)
                }
                val nearEnd = (durSecLong - posSecLong) <= leadSec
                val outroSeg = liveReq.segments?.outro
                val nearOutro = outroSeg != null && posSecLong >= (outroSeg.startSec.toLong() - leadSec).coerceAtLeast(30L)
                if (nearEnd || nearOutro) {
                    prefetchTriggered = true
                    currentOnPrefetchNext()
                }
            }
            // Autoplay Up Next countdown at credits start (anchored to actual stream duration when release cuts
            // differ from IntroDB's file length, or learned from sibling episodes / scaled fallback).
            // Never trigger Up Next before an indexed post-credits scene finishes.
            if (!liveReq.isLive && liveReq.nextEpisode != null && durMs > 120_000L) {
                val durSecD = durMs / 1000.0
                val isSeries = liveReq.mediaType.equals("series", true) || liveReq.mediaType.equals("tv", true)
                val outroSeg = liveReq.segments?.outro
                val postCreditsSeg = liveReq.segments?.postCredits
                val waitingForPostCredits = postCreditsSeg != null && posSec < postCreditsSeg.endSec - 1.0
                val maxSeriesOutro = if (durSecD <= 32.0 * 60.0) 150.0 else 240.0
                val minSeriesFrac = if (durSecD <= 32.0 * 60.0) 0.82 else 0.80
                val validOutro = outroSeg != null && durSecD > 0.0 &&
                    (outroSeg.confidence == null || outroSeg.confidence >= 0.6) &&
                    (outroSeg.endSec - outroSeg.startSec) in 5.0..(if (isSeries) maxSeriesOutro else 900.0) &&
                    outroSeg.startSec >= durSecD * (if (isSeries) minSeriesFrac else 0.65)
                // Release-cut drift alignment + credits entry buffer:
                // - Anchor to our stream's real end when release cuts differ (+3..45s or -3..-120s) without post-credits.
                // - Add a grace buffer (+8s for uncorroborated single submissions >28s like bulk 40s estimates on 30s credits,
                //   +3s for corroborated or short <=28s outros) so Up Next slides in right after credits begin.
                val effectiveOutroStart = if (validOutro && isSeries) {
                    val outroDur = outroSeg!!.endSec - outroSeg.startSec
                    val endDiff = durSecD - outroSeg.endSec
                    val shouldAnchor = postCreditsSeg == null && ((endDiff in 3.0..45.0) || (endDiff < -3.0 && endDiff >= -120.0))
                    val anchoredStart = if (shouldAnchor) {
                        (durSecD - outroDur).coerceIn(durSecD * minSeriesFrac, durSecD - 10.0)
                    } else {
                        outroSeg.startSec
                    }
                    val anchoredEnd = if (shouldAnchor) durSecD else outroSeg.endSec
                    val subCount = outroSeg.submissionCount ?: 1
                    val leadInSec = if (subCount <= 1) (if (outroDur > 28.0) 8.0 else 3.0) else 3.0
                    val maxAllowedStart = maxOf(anchoredStart, anchoredEnd - minOf(18.0, outroDur * 0.6))
                    minOf(maxAllowedStart, anchoredStart + leadInSec)
                } else {
                    outroSeg?.startSec ?: durSecD
                }
                val learnedRawSec = liveReq.segments?.estimatedOutroDurationSec?.takeIf { it in 18.0..120.0 }
                val learnedOutroSec = learnedRawSec?.let { raw ->
                    (if (raw > 30.0) raw - 8.0 else raw - 3.0).coerceIn(20.0, 90.0)
                }
                val fallbackWindowSec = learnedOutroSec ?: when {
                    durSecD <= 32.0 * 60.0 -> 30.0
                    durSecD <= 55.0 * 60.0 -> 42.0
                    else -> 55.0
                }
                val creditsTriggerSec = if (validOutro) effectiveOutroStart else (durSecD - fallbackWindowSec)
                // If the user sought back well before credits, reset the Up Next prompt so it pops up cleanly again.
                if ((upNextTriggered || upNextFloatingVisible) && posSec < creditsTriggerSec - 10.0 && (postCreditsSeg == null || posSec < postCreditsSeg.endSec - 10.0)) {
                    upNextTriggered = false
                    upNextFloatingVisible = false
                    upNextAutoHidden = false
                    upNextDismissed = false
                }
                if (!transitioningToNext) {
                    val inCredits = !waitingForPostCredits && validOutro && posSec >= effectiveOutroStart && posSec < durSecD - 1.0
                    val nearEndFallback = !waitingForPostCredits && !validOutro && posSec > 30.0 && (durSecD - posSec) <= fallbackWindowSec
                    val afterPostCredits = postCreditsSeg != null && posSec >= postCreditsSeg.endSec - 1.0 && posSec < durSecD - 1.0
                    if (inCredits || afterPostCredits || nearEndFallback) {
                        if (!upNextTriggered) upNextTriggered = true
                        if (liveApp.autoPlayNextEpisode && !upNextDismissed && !upNextAutoHidden && !upNextFloatingVisible) {
                            upNextFloatingVisible = true
                        }
                    }
                }
            }
            if (controlsVisible && isPlaying && !showTracksDrawer && !showSourcesDrawer && !showXRayDrawer && !isScrubFocused && errorMsg == null) {
                if (System.currentTimeMillis() - lastInteractionMs > 6500L) {
                    controlsVisible = false
                    scrubMs = -1L
                }
            }
            if (quickSeekVisible && System.currentTimeMillis() - lastQuickSeekMs > 2200L) {
                quickSeekVisible = false
                quickSeekDeltaSec = 0
            }
        }
    }

    // Eligible skip action based on playback position (remains accessible in the playback controls row
    // even after the automatic floating popup auto-hides after 12 seconds).
    val eligibleSkipSegment: Triple<String, String, Double>? = remember(posMs, durMs, request.segments, request.mediaType, request.nextEpisode, appearance.autoPlayNextEpisode) {
        val sec = posMs / 1000.0
        val durSec = durMs / 1000.0
        val isSeries = request.mediaType.equals("series", true) || request.mediaType.equals("tv", true)
        fun isSafeIntro(seg: MediaSegment?): Boolean {
            if (seg == null) return false
            val d = seg.endSec - seg.startSec
            if (d < 5.0 || d > 210.0 || seg.startSec > 900.0) return false
            if (seg.confidence != null && seg.confidence < 0.6) return false
            if (durSec > 0.0 && (seg.startSec >= durSec * 0.38 || seg.endSec >= durSec * 0.5)) return false
            return true
        }
        val maxSeriesOutro = if (durSec <= 32.0 * 60.0) 150.0 else 240.0
        val minSeriesFrac = if (durSec <= 32.0 * 60.0) 0.82 else 0.80
        fun isSafeOutro(seg: MediaSegment?): Boolean {
            if (seg == null) return false
            val d = seg.endSec - seg.startSec
            val maxOutro = if (isSeries) maxSeriesOutro else 900.0
            val minFrac = if (isSeries) minSeriesFrac else 0.65
            if (d < 5.0 || d > maxOutro) return false
            if (seg.confidence != null && seg.confidence < 0.6) return false
            if (durSec > 0.0 && seg.startSec < durSec * minFrac) return false
            return true
        }
        val intro = request.segments?.intro
        val outro = request.segments?.outro
        val postCredits = request.segments?.postCredits
        val hasSafeOutro = isSafeOutro(outro)
        val effectiveSeriesOutroEnd = if (hasSafeOutro && isSeries && postCredits == null && durSec > 0.0) {
            val endDiff = durSec - outro!!.endSec
            if ((endDiff in 3.0..45.0) || (endDiff < -3.0 && endDiff >= -120.0)) durSec else outro.endSec
        } else {
            outro?.endSec ?: durSec
        }
        val effectiveSeriesOutroStart = if (hasSafeOutro && isSeries && durSec > 0.0) {
            val outroDur = outro!!.endSec - outro.startSec
            val endDiff = durSec - outro.endSec
            val shouldAnchor = postCredits == null && ((endDiff in 3.0..45.0) || (endDiff < -3.0 && endDiff >= -120.0))
            val anchoredStart = if (shouldAnchor) {
                (durSec - outroDur).coerceIn(durSec * minSeriesFrac, durSec - 10.0)
            } else {
                outro.startSec
            }
            val subCount = outro.submissionCount ?: 1
            val leadInSec = if (subCount <= 1) (if (outroDur > 28.0) 8.0 else 3.0) else 3.0
            val maxAllowedStart = maxOf(anchoredStart, effectiveSeriesOutroEnd - minOf(18.0, outroDur * 0.6))
            minOf(maxAllowedStart, anchoredStart + leadInSec)
        } else {
            outro?.startSec ?: durSec
        }
        val learnedRawSec = request.segments?.estimatedOutroDurationSec?.takeIf { it in 18.0..120.0 }
        val learnedOutroSec = learnedRawSec?.let { raw ->
            (if (raw > 30.0) raw - 8.0 else raw - 3.0).coerceIn(20.0, 90.0)
        }
        val fallbackCreditsWindowSec = learnedOutroSec ?: when {
            durSec <= 32.0 * 60.0 -> 30.0
            durSec <= 55.0 * 60.0 -> 42.0
            else -> 55.0
        }
        val candidate = when {
            isSafeIntro(intro) && sec >= intro!!.startSec && sec < intro.endSec - 1.0 -> {
                val target = if (durSec > 0.0) minOf(intro.endSec, durSec - 1.0) else intro.endSec
                Triple("intro", "Skip Intro · → ${formatMs((target * 1000.0).toLong())}", target)
            }
            // Upcoming post-credits scene (works for BOTH movies like Marvel AND post-credits TV episodes)
            postCredits != null && sec < postCredits.startSec - 2.0 && (
                (hasSafeOutro && sec >= outro!!.startSec) ||
                    (!hasSafeOutro && durSec > 0.0 && sec >= maxOf(postCredits.startSec - 480.0, durSec * 0.80))
                ) -> {
                Triple(
                    "post-credits",
                    "Skip to Post-Credits · → ${formatMs((postCredits.startSec * 1000.0).toLong())}",
                    postCredits.startSec,
                )
            }
            // Movie outro: ONLY offer Skip Credits if outro.endSec lands well before EOF (meaning a post-credits
            // scene begins at outro.endSec). NEVER skip to the end of a movie or past unindexed post-credits!
            !isSeries && hasSafeOutro && sec >= outro!!.startSec && sec < outro.endSec - 2.0 && durSec > 0.0 && outro.endSec < durSec - 25.0 -> {
                val segKey = if (postCredits != null && sec >= postCredits.endSec) "post-credits-2" else "post-credits-outro"
                Triple(
                    segKey,
                    "Skip to Post-Credits · → ${formatMs((outro.endSec * 1000.0).toLong())}",
                    outro.endSec,
                )
            }
            // Series outro when autoplay is disabled (or next episode not available): allow skipping credits
            isSeries && hasSafeOutro && sec >= effectiveSeriesOutroStart && sec < effectiveSeriesOutroEnd - 1.0 -> {
                if (durSec > 0.0 && effectiveSeriesOutroEnd < durSec - 15.0) {
                    Triple("outro", "Skip Credits · → ${formatMs((effectiveSeriesOutroEnd * 1000.0).toLong())}", effectiveSeriesOutroEnd)
                } else if (request.nextEpisode != null) {
                    Triple("outro-next", "Skip Credits · Next Episode", -1.0)
                } else {
                    null
                }
            }
            // Series fallback when autoplay is disabled and no IntroDB outro exists
            isSeries && !hasSafeOutro && request.nextEpisode != null && !appearance.autoPlayNextEpisode &&
                durSec > 120.0 && sec > 30.0 && (durSec - sec) <= fallbackCreditsWindowSec -> {
                Triple("outro-next", "Skip Credits · Next Episode", -1.0)
            }
            else -> null
        }
        candidate
    }

    fun compactSkipRowLabel(segKey: String): String = when (segKey) {
        "intro" -> "Skip Intro"
        "recap" -> "Skip Recap"
        "post-credits", "post-credits-outro", "post-credits-2" -> "Skip to Post-Credits"
        "outro-next" -> "Skip Credits · Next Ep"
        "outro" -> "Skip Credits"
        else -> "Skip"
    }

    fun executeSkipSegment(segKey: String, targetSec: Double) {
        hiddenFloatingSkipKeys = hiddenFloatingSkipKeys + segKey
        if (segKey == "outro-next" && request.nextEpisode != null) {
            if (!autoMarkedWatched && !currentRequest.isLive && durMs > 60_000L && posMs.toFloat() / durMs.toFloat() >= 0.60f) {
                autoMarkedWatched = true
                currentOnMarkWatched()
            }
            transitioningToNext = true
            upNextFloatingVisible = false
            currentOnPlayNext()
        } else {
            val targetMs = (targetSec * 1000.0).toLong().coerceAtLeast(0L)
            player.seekTo(targetMs)
            posMs = targetMs
            controlsVisible = false
        }
    }

    // Retry focus transfer across several frames so Play/Pause (or Skip/Up Next button when HUD is hidden) receives focus cleanly.
    val anyDrawerOpen = showTracksDrawer || showSourcesDrawer || showXRayDrawer
    val upNextVisible = request.nextEpisode != null && upNextFloatingVisible && !controlsVisible && errorMsg == null && !anyDrawerOpen
    val suppressOutroNextBecauseUpNext = upNextTriggered && eligibleSkipSegment?.first == "outro-next"
    val skipSegmentVisible = !upNextFloatingVisible &&
        eligibleSkipSegment != null &&
        !suppressOutroNextBecauseUpNext &&
        eligibleSkipSegment.first !in hiddenFloatingSkipKeys &&
        !controlsVisible &&
        errorMsg == null &&
        !anyDrawerOpen
    val floatingActionActive = upNextVisible || skipSegmentVisible

    // Auto-hide floating skip pill after 12 seconds if not clicked — the action stays available in the playback controls row.
    LaunchedEffect(eligibleSkipSegment?.first, skipSegmentVisible) {
        val segKey = eligibleSkipSegment?.first ?: return@LaunchedEffect
        if (!skipSegmentVisible) return@LaunchedEffect
        delay(12_000L)
        hiddenFloatingSkipKeys = hiddenFloatingSkipKeys + segKey
    }

    // Auto-hide floating Up Next card after 12 seconds if not clicked — moves to the playback controls row
    // while keeping end-of-episode autoplay enabled unless the user explicitly cancels.
    LaunchedEffect(upNextVisible, isOverlayActive) {
        if (!upNextVisible || isOverlayActive || transitioningToNext) return@LaunchedEffect
        delay(12_000L)
        upNextFloatingVisible = false
        upNextAutoHidden = true
    }

    LaunchedEffect(eligibleSkipSegment?.first, skipSegmentVisible, isOverlayActive) {
        if (!skipSegmentVisible || isOverlayActive) return@LaunchedEffect
        repeat(8) {
            withFrameNanos { }
            if (runCatching { skipSegmentFocusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }

    LaunchedEffect(controlsVisible, showTracksDrawer, showSourcesDrawer, showXRayDrawer, errorMsg, isOverlayActive, upNextVisible, skipSegmentVisible) {
        if (isOverlayActive) return@LaunchedEffect
        val target = when {
            showTracksDrawer -> tracksDrawerFocusRequester
            showSourcesDrawer -> sourcesDrawerFocusRequester
            showXRayDrawer -> xrayDrawerFocusRequester
            errorMsg != null -> retryFocusRequester
            upNextVisible && !controlsVisible -> upNextFocusRequester
            skipSegmentVisible && !controlsVisible -> skipSegmentFocusRequester
            controlsVisible -> playPauseFocusRequester
            else -> rootFocusRequester
        }
        repeat(6) {
            withFrameNanos { }
            if (runCatching { target.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }

    LaunchedEffect(skipToast) {
        if (skipToast != null) {
            delay(2200L)
            skipToast = null
        }
    }

    val filteredAudio = remember(audioChoices, appearance.onlyShowPreferredAudio, appearance.preferredAudioLang, appearance.includeOriginalAudio, request.originalLanguage, showAllAudio) {
        if (!appearance.onlyShowPreferredAudio || showAllAudio) audioChoices
        else audioChoices.filter { ch ->
            ch.selected ||
                matchesLang(ch.lang, ch.label, appearance.preferredAudioLang) ||
                (appearance.includeOriginalAudio && matchesLang(ch.lang, ch.label, request.originalLanguage))
        }.ifEmpty { audioChoices }
    }
    val hiddenAudioCount = (audioChoices.size - filteredAudio.size).coerceAtLeast(0)

    val filteredSubs = remember(subChoices, appearance.onlyShowPreferredSubs, appearance.preferredSubLang, showAllSubs, userManuallyPickedSub) {
        if (!appearance.onlyShowPreferredSubs || showAllSubs || appearance.preferredSubLang == "off") subChoices
        else subChoices.filter { ch ->
            ch.isOff || (ch.selected && userManuallyPickedSub) || matchesLang(ch.lang, ch.label, appearance.preferredSubLang)
        }
    }
    val filteredExternalSubs = remember(
        request.externalSubtitles,
        activeExternalSub,
        failedExternalSubUrls,
        appearance.onlyShowPreferredSubs,
        appearance.preferredSubLang,
        showAllSubs,
    ) {
        val available = request.externalSubtitles.filter { ext ->
            ext.id == activeExternalSub?.id || ext.url !in failedExternalSubUrls
        }
        if (!appearance.onlyShowPreferredSubs || showAllSubs || appearance.preferredSubLang == "off") {
            available
        } else {
            available.filter { ext ->
                ext.id == activeExternalSub?.id || matchesLang(ext.lang, ext.label, appearance.preferredSubLang)
            }
        }
    }
    val hiddenSubCount = (
        (subChoices.size - filteredSubs.size).coerceAtLeast(0) +
            (request.externalSubtitles.size - filteredExternalSubs.size).coerceAtLeast(0)
        )

    val overlayActive = controlsVisible || anyDrawerOpen || errorMsg != null || floatingActionActive

    fun handlePlayerBack() {
        when {
            showXRayDrawer -> {
                if (selectedXRayActor != null) selectedXRayActor = null else showXRayDrawer = false
            }
            showTracksDrawer -> showTracksDrawer = false
            showSourcesDrawer -> showSourcesDrawer = false
            controlsVisible && errorMsg == null -> {
                controlsVisible = false
                scrubMs = -1L
                quickSeekVisible = false
                quickSeekDeltaSec = 0
                runCatching { rootFocusRequester.requestFocus() }
            }
            upNextVisible -> {
                upNextFloatingVisible = false
                upNextAutoHidden = true
                runCatching { rootFocusRequester.requestFocus() }
            }
            skipSegmentVisible -> {
                eligibleSkipSegment?.first?.let { hiddenFloatingSkipKeys = hiddenFloatingSkipKeys + it }
                runCatching { rootFocusRequester.requestFocus() }
            }
            else -> onClose()
        }
    }

    BackHandler(enabled = !isOverlayActive) {
        handlePlayerBack()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .focusRequester(rootFocusRequester)
            .focusable(enabled = !overlayActive)
            .onPreviewKeyEvent { evt ->
                if (isOverlayActive) return@onPreviewKeyEvent false
                if (evt.type == KeyEventType.KeyDown) {
                    lastInteractionMs = System.currentTimeMillis()
                    val code = evt.nativeKeyEvent.keyCode

                    // Hardware media buttons always control playback directly regardless of focus.
                    when (code) {
                        AndroidKeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                            if (player.isPlaying) player.pause() else player.play()
                            wakeControls()
                            return@onPreviewKeyEvent true
                        }
                        AndroidKeyEvent.KEYCODE_MEDIA_PAUSE -> {
                            player.pause()
                            wakeControls()
                            return@onPreviewKeyEvent true
                        }
                        AndroidKeyEvent.KEYCODE_MEDIA_PLAY -> {
                            player.play()
                            wakeControls()
                            return@onPreviewKeyEvent true
                        }
                    }

                    if (!overlayActive) {
                        when (code) {
                            AndroidKeyEvent.KEYCODE_BACK -> {
                                // Let BackHandler consume KEYCODE_BACK once without falling through to wakeControls().
                                return@onPreviewKeyEvent false
                            }
                            AndroidKeyEvent.KEYCODE_ESCAPE -> {
                                handlePlayerBack()
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                if (request.isLive) {
                                    seekLiveBy(-10_000L)
                                } else {
                                    scheduleVodSeek(-10_000L)
                                }
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                if (request.isLive) {
                                    seekLiveBy(10_000L)
                                } else {
                                    scheduleVodSeek(10_000L)
                                }
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_CENTER,
                            AndroidKeyEvent.KEYCODE_ENTER,
                            AndroidKeyEvent.KEYCODE_NUMPAD_ENTER,
                            -> {
                                quickSeekVisible = false
                                quickSeekDeltaSec = 0
                                if (player.isPlaying) player.pause() else player.play()
                                wakeControls()
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_UP,
                            AndroidKeyEvent.KEYCODE_DPAD_DOWN,
                            AndroidKeyEvent.KEYCODE_MENU,
                            -> {
                                quickSeekVisible = false
                                quickSeekDeltaSec = 0
                                wakeControls()
                                return@onPreviewKeyEvent true
                            }
                            else -> wakeControls()
                        }
                    } else if (code == AndroidKeyEvent.KEYCODE_ESCAPE) {
                        handlePlayerBack()
                        return@onPreviewKeyEvent true
                    } else if (floatingActionActive && !controlsVisible && code == AndroidKeyEvent.KEYCODE_MENU) {
                        wakeControls()
                        return@onPreviewKeyEvent true
                    }
                }
                false
            },
    ) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    this.player = player
                    useController = false
                    isFocusable = false
                    isFocusableInTouchMode = false
                    descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
                    setBackgroundColor(AndroidColor.BLACK)
                    setShutterBackgroundColor(AndroidColor.BLACK)
                    resizeMode = resizeModes[aspectModeIdx]
                    keepScreenOn = true
                    subtitleView?.apply {
                        setApplyEmbeddedStyles(false)
                        setApplyEmbeddedFontSizes(false)
                        setStyle(buildCaptionStyle(appearance))
                        setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSp(appearance.subtitleSize))
                        setBottomPaddingFraction(0.06f)
                        visibility = if (activeExternalSub != null) View.GONE else View.VISIBLE
                    }
                }.also { playerViewRef = it }
            },
            update = { view ->
                view.resizeMode = resizeModes[aspectModeIdx]
                view.subtitleView?.apply {
                    setApplyEmbeddedStyles(false)
                    setApplyEmbeddedFontSizes(false)
                    setStyle(buildCaptionStyle(appearance))
                    setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSp(appearance.subtitleSize))
                    setBottomPaddingFraction(0.06f)
                    visibility = if (activeExternalSub != null) View.GONE else View.VISIBLE
                    invalidate()
                }
            },
            modifier = Modifier.fillMaxSize(),
        )

        // Buffer-preserving sidecar SubtitleView for external addon subtitles (SubSense, OpenSubtitles, AIOStreams, etc.)
        AndroidView(
            factory = { ctx ->
                SubtitleView(ctx).apply {
                    isFocusable = false
                    isFocusableInTouchMode = false
                    setApplyEmbeddedStyles(false)
                    setApplyEmbeddedFontSizes(false)
                    setStyle(buildCaptionStyle(appearance))
                    setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSp(appearance.subtitleSize))
                    setBottomPaddingFraction(0.06f)
                    visibility = if (activeExternalSub != null) View.VISIBLE else View.GONE
                }.also { sidecarSubtitleViewRef = it }
            },
            update = { view ->
                view.setApplyEmbeddedStyles(false)
                view.setApplyEmbeddedFontSizes(false)
                view.setStyle(buildCaptionStyle(appearance))
                view.setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSp(appearance.subtitleSize))
                view.setBottomPaddingFraction(0.06f)
                view.visibility = if (activeExternalSub != null) View.VISIBLE else View.GONE
                if (activeExternalSub == null) view.setCues(emptyList())
                view.invalidate()
            },
            modifier = Modifier.fillMaxSize(),
        )

        if (isBuffering && errorMsg == null) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .align(Alignment.Center)
                    .clip(RoundedCornerShape(18.dp))
                    .background(Color(0xD9111118))
                    .border(1.dp, accentColor.copy(alpha = 0.45f), RoundedCornerShape(18.dp))
                    .padding(horizontal = 24.dp, vertical = 18.dp),
            ) {
                CircularProgressIndicator(
                    color = accentColor,
                    strokeWidth = 3.dp,
                    modifier = Modifier.size(34.dp),
                )
                Text(
                    if (!hasRenderedFirstFrame) connectingNote else "Buffering...",
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (!hasRenderedFirstFrame) {
                    val activeSourceSummary = activeStreamMeta?.let {
                        listOfNotNull(
                            it.addonName.takeIf { s -> s.isNotBlank() },
                            it.badges.resolution,
                            it.badges.sizeGb?.let { g -> "%.1f GB".format(g) },
                        ).joinToString(" · ")
                    }?.takeIf { it.isNotBlank() }
                    Text(
                        activeSourceSummary ?: request.subtitle?.takeIf { it.isNotBlank() } ?: request.title,
                        color = CitadelColors.TextSecondary,
                        fontSize = 11.5.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        "Back to cancel · Menu/Down for Sources",
                        color = CitadelColors.TextMuted,
                        fontSize = 10.sp,
                    )
                }
            }
        }

        skipToast?.let { msg ->
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 48.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color(0xE6064E3B))
                    .border(1.dp, Color(0xFF34D399), RoundedCornerShape(50))
                    .padding(horizontal = 18.dp, vertical = 8.dp),
            ) {
                Text(msg, color = Color(0xFFA7F3D0), fontWeight = FontWeight.Bold, fontSize = 13.sp)
            }
        }

        AnimatedVisibility(
            visible = errorMsg != null,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.Center),
        ) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .clip(RoundedCornerShape(20.dp))
                    .background(Color(0xEE18181B))
                    .border(1.dp, Color(0xFFFB7185), RoundedCornerShape(20.dp))
                    .padding(24.dp),
            ) {
                Text("Playback Error", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Spacer(Modifier.height(6.dp))
                Text(errorMsg.orEmpty(), color = Color(0xFFFCA5A5), fontSize = 13.sp)
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.focusGroup()) {
                    TvPillButton(
                        label = "Retry",
                        icon = Icons.Rounded.Refresh,
                        accentColor = accentColor,
                        modifier = Modifier.focusRequester(retryFocusRequester),
                        onClick = {
                            errorMsg = null
                            player.prepare()
                            player.play()
                        },
                    )
                    if (request.streams.size > 1) {
                        TvPillButton("Switch Source", accentColor, icon = Icons.Rounded.Layers) { showSourcesDrawer = true }
                    }
                    TvPillButton("Back", accentColor, icon = Icons.AutoMirrored.Rounded.ArrowBack, onClick = onClose)
                }
            }
        }

        // Minimal Left/Right Quick-Seek bar (no settings/buttons — full controls open ONLY on OK/Up/Down/Menu)
        val quickSeekMaxMs = if (request.isLive) liveWindowDurationMs else durMs
        AnimatedVisibility(
            visible = quickSeekVisible && !controlsVisible && !anyDrawerOpen && errorMsg == null && (!request.isLive || liveSeekable) && quickSeekMaxMs > 0L,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            val prog = (posMs.toFloat() / quickSeekMaxMs.coerceAtLeast(1L).toFloat()).coerceIn(0f, 1f)
            val deltaLabel = if (quickSeekDeltaSec >= 0) "+${quickSeekDeltaSec}s" else "${quickSeekDeltaSec}s"
            val quickEndsAt = if (!request.isLive && durMs > 0L) {
                formatEndsAt(
                    posMs,
                    durMs,
                    speeds.getOrElse(speedIdx) { 1.0f },
                    clockNowMs,
                    appearance.clock24h,
                )
            } else null
            val hudLabel = if (request.isLive) {
                if (liveBehindSec <= 2L) "LIVE EDGE  ·  $deltaLabel" else "-${liveBehindSec}s behind live  ·  $deltaLabel"
            } else {
                "${formatMs(posMs)}  ·  $deltaLabel${quickEndsAt?.let { "  ·  Ends at $it" }.orEmpty()}"
            }
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xC8000000))))
                    .padding(horizontal = 28.dp, vertical = 16.dp),
            ) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(Color(0xD9111118))
                        .border(1.dp, accentColor.copy(alpha = 0.7f), RoundedCornerShape(50))
                        .padding(horizontal = 12.dp, vertical = 4.dp),
                ) {
                    Text(
                        hudLabel,
                        color = Color.White,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text(
                        if (request.isLive) "-${formatMs((liveWindowDurationMs - posMs).coerceAtLeast(0L))}" else formatMs(posMs),
                        color = Color.White,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Spacer(Modifier.width(10.dp))
                    LinearProgressIndicator(
                        progress = { prog },
                        color = if (request.isLive && liveBehindSec > 4L) Color(0xFFD97706) else accentColor,
                        trackColor = Color.White.copy(alpha = 0.25f),
                        modifier = Modifier.weight(1f).height(4.dp).clip(CircleShape),
                    )
                    Spacer(Modifier.width(10.dp))
                    Text(
                        if (request.isLive) "LIVE" else formatMs(durMs),
                        color = if (request.isLive) Color(0xFFEF4444) else CitadelColors.TextSecondary,
                        fontSize = 11.sp,
                        fontWeight = if (request.isLive) FontWeight.Bold else FontWeight.Normal,
                    )
                }
            }
        }

        AnimatedVisibility(
            visible = controlsVisible && errorMsg == null && !anyDrawerOpen,
            enter = fadeIn(),
            exit = fadeOut(),
        ) {
            Box(Modifier.fillMaxSize().focusGroup()) {
                // Top Overlay
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopStart)
                        .background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent)))
                        .padding(horizontal = 24.dp, vertical = 14.dp),
                ) {
                    TvPillButton("Back", accentColor, icon = Icons.AutoMirrored.Rounded.ArrowBack, compact = true, onClick = onClose)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(request.title, color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        request.subtitle?.takeIf { it.isNotBlank() }?.let {
                            Text(it, color = CitadelColors.TextSecondary, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    if (!request.isLive && !activeVideoBadge.isNullOrBlank()) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .background(Color(0x9918181F))
                                .border(1.dp, Color.White.copy(alpha = 0.22f), RoundedCornerShape(50))
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text(
                                activeVideoBadge.orEmpty(),
                                color = Color.White,
                                fontSize = 10.5.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                    if (request.isLive) {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (liveLowLatency) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(50))
                                        .background(Color(0xFF059669))
                                        .padding(horizontal = 9.dp, vertical = 3.dp),
                                ) {
                                    Text("LOW LATENCY", color = Color.White, fontWeight = FontWeight.Black, fontSize = 10.sp)
                                }
                            }
                            val behind = liveSeekable && liveBehindSec > 4L
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .background(if (behind) Color(0xFFD97706) else Color(0xFFDC2626))
                                    .padding(horizontal = 9.dp, vertical = 3.dp),
                            ) {
                                Text(
                                    if (behind) "LIVE · -${liveBehindSec}s" else "LIVE",
                                    color = Color.White,
                                    fontWeight = FontWeight.Black,
                                    fontSize = 10.sp,
                                )
                            }
                        }
                    }
                }

                // Bottom Overlay
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomStart)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xEE000000))))
                        .padding(horizontal = 24.dp, vertical = 14.dp),
                ) {
                    // Thumbnail preview bubble while scrubbing with D-pad on the seekbar
                    if (!request.isLive && durMs > 0L && isScrubFocused && scrubMs >= 0L) {
                        val deltaSec = ((scrubMs - posMs) / 1000L).toInt()
                        val deltaLabel = if (deltaSec >= 0) "+${deltaSec}s" else "${deltaSec}s"
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier
                                .padding(bottom = 10.dp)
                                .width(208.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(Color(0xF0111118))
                                .border(1.5.dp, accentColor, RoundedCornerShape(14.dp))
                                .padding(6.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .aspectRatio(16f / 9f)
                                    .clip(RoundedCornerShape(9.dp))
                                    .background(Color.Black),
                            ) {
                                val bmp = scrubThumb
                                if (bmp != null) {
                                    Image(bitmap = bmp.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                                } else {
                                    val fallbackImg = request.backdrop ?: request.poster
                                    if (!fallbackImg.isNullOrBlank()) {
                                        AsyncImage(model = fallbackImg, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                                    }
                                }
                                if (scrubLoading) {
                                    Box(
                                        modifier = Modifier
                                            .align(Alignment.TopEnd)
                                            .padding(6.dp)
                                            .clip(CircleShape)
                                            .background(Color(0xBB000000))
                                            .padding(4.dp),
                                    ) {
                                        CircularProgressIndicator(color = accentColor, strokeWidth = 2.dp, modifier = Modifier.size(12.dp))
                                    }
                                }
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "${formatMs(scrubMs)}  ·  $deltaLabel",
                                color = Color.White,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }

                    // Focusable D-pad Seekbar
                    if (!request.isLive && durMs > 0L) {
                        val displayPos = if (scrubMs >= 0L) scrubMs else posMs
                        val prog = (displayPos.toFloat() / durMs.toFloat()).coerceIn(0f, 1f)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .border(if (isScrubFocused) 1.5.dp else 0.dp, if (isScrubFocused) accentColor else Color.Transparent, RoundedCornerShape(10.dp))
                                .background(if (isScrubFocused) Color(0x33FFFFFF) else Color.Transparent)
                                .onFocusChanged {
                                    val gaining = it.isFocused && !isScrubFocused
                                    val losing = !it.isFocused && isScrubFocused
                                    isScrubFocused = it.isFocused
                                    if (gaining) {
                                        preScrubPosMs = posMs
                                        wasPlayingBeforeScrub = isPlaying
                                        liveScrubMoved = false
                                        scrubMs = posMs
                                        scope.launch {
                                            val seed = capturePlayerViewFrame(playerViewRef, player.videoSize.width, player.videoSize.height, 320)
                                            if (seed != null && scrubThumb == null) scrubThumb = seed
                                        }
                                    }
                                    if (losing) {
                                        scrubMs = -1L
                                        scrubLoading = false
                                        liveScrubMoved = false
                                    }
                                }
                                .onPreviewKeyEvent { evt ->
                                    if (evt.type == KeyEventType.KeyDown && isScrubFocused) {
                                        val step = if (evt.nativeKeyEvent.repeatCount > 2) 30_000L else 10_000L
                                        when (evt.nativeKeyEvent.keyCode) {
                                            AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                                scheduleVodSeek(-step, fromScrubBar = true)
                                                return@onPreviewKeyEvent true
                                            }
                                            AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                                scheduleVodSeek(step, fromScrubBar = true)
                                                return@onPreviewKeyEvent true
                                            }
                                            AndroidKeyEvent.KEYCODE_DPAD_CENTER,
                                            AndroidKeyEvent.KEYCODE_ENTER,
                                            AndroidKeyEvent.KEYCODE_NUMPAD_ENTER,
                                            -> {
                                                scrubMs = -1L
                                                scrubLoading = false
                                                liveScrubMoved = false
                                                if (!player.isPlaying) player.play()
                                                wakeControls()
                                                return@onPreviewKeyEvent true
                                            }
                                            AndroidKeyEvent.KEYCODE_BACK -> {
                                                scrubMs = -1L
                                                scrubLoading = false
                                                liveScrubMoved = false
                                                runCatching { playPauseFocusRequester.requestFocus() }
                                                return@onPreviewKeyEvent true
                                            }
                                        }
                                    }
                                    false
                                }
                                .focusable()
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                        ) {
                            Text(formatMs(displayPos), color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.width(10.dp))
                            LinearProgressIndicator(
                                progress = { prog },
                                color = accentColor,
                                trackColor = Color.White.copy(alpha = 0.22f),
                                modifier = Modifier.weight(1f).height(if (isScrubFocused) 6.dp else 4.dp).clip(CircleShape),
                            )
                            Spacer(Modifier.width(10.dp))
                            val vodEndsAt = formatEndsAt(
                                displayPos,
                                durMs,
                                speeds.getOrElse(speedIdx) { 1.0f },
                                clockNowMs,
                                appearance.clock24h,
                            )
                            Text(
                                if (vodEndsAt != null) "${formatMs(durMs)}  ·  Ends at $vodEndsAt" else formatMs(durMs),
                                color = CitadelColors.TextSecondary,
                                fontSize = 11.sp,
                            )
                        }
                        Spacer(Modifier.height(8.dp))
                    }

                    // Focusable D-pad Live DVR Seekbar
                    if (request.isLive && liveSeekable && liveWindowDurationMs > 5_000L) {
                        val edgeMarginMs = if (liveLowLatency) 500L else 1_500L
                        val liveMaxPos = (liveWindowDurationMs - edgeMarginMs).coerceAtLeast(0L)
                        val displayPos = if (scrubMs >= 0L) scrubMs else posMs
                        val prog = (displayPos.toFloat() / liveWindowDurationMs.toFloat()).coerceIn(0f, 1f)
                        val behindDisplayMs = (liveWindowDurationMs - displayPos).coerceAtLeast(0L)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .border(if (isScrubFocused) 1.5.dp else 0.dp, if (isScrubFocused) accentColor else Color.Transparent, RoundedCornerShape(10.dp))
                                .background(if (isScrubFocused) Color(0x33FFFFFF) else Color.Transparent)
                                .onFocusChanged {
                                    val gaining = it.isFocused && !isScrubFocused
                                    val losing = !it.isFocused && isScrubFocused
                                    isScrubFocused = it.isFocused
                                    if (gaining) {
                                        preScrubPosMs = posMs
                                        scrubMs = posMs
                                    }
                                    if (losing) {
                                        scrubMs = -1L
                                    }
                                }
                                .onPreviewKeyEvent { evt ->
                                    if (evt.type == KeyEventType.KeyDown && isScrubFocused) {
                                        val step = if (evt.nativeKeyEvent.repeatCount > 2) 20_000L else 10_000L
                                        when (evt.nativeKeyEvent.keyCode) {
                                            AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                                val target = ((if (scrubMs >= 0L) scrubMs else posMs) - step).coerceIn(0L, liveMaxPos)
                                                scrubMs = target
                                                posMs = target
                                                player.seekTo(target)
                                                liveBehindSec = ((liveWindowDurationMs - target).coerceAtLeast(0L) / 1000L)
                                                lastInteractionMs = System.currentTimeMillis()
                                                return@onPreviewKeyEvent true
                                            }
                                            AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                                val target = ((if (scrubMs >= 0L) scrubMs else posMs) + step).coerceIn(0L, liveMaxPos)
                                                scrubMs = target
                                                posMs = target
                                                player.seekTo(target)
                                                liveBehindSec = ((liveWindowDurationMs - target).coerceAtLeast(0L) / 1000L)
                                                lastInteractionMs = System.currentTimeMillis()
                                                return@onPreviewKeyEvent true
                                            }
                                            AndroidKeyEvent.KEYCODE_DPAD_CENTER,
                                            AndroidKeyEvent.KEYCODE_ENTER,
                                            AndroidKeyEvent.KEYCODE_NUMPAD_ENTER,
                                            -> {
                                                scrubMs = -1L
                                                wakeControls()
                                                return@onPreviewKeyEvent true
                                            }
                                            AndroidKeyEvent.KEYCODE_BACK -> {
                                                scrubMs = -1L
                                                runCatching { playPauseFocusRequester.requestFocus() }
                                                return@onPreviewKeyEvent true
                                            }
                                        }
                                    }
                                    false
                                }
                                .focusable()
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                        ) {
                            Text("-${formatMs(behindDisplayMs)}", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.width(10.dp))
                            LinearProgressIndicator(
                                progress = { prog },
                                color = if (behindDisplayMs > 4_000L) Color(0xFFD97706) else Color(0xFFEF4444),
                                trackColor = Color.White.copy(alpha = 0.22f),
                                modifier = Modifier.weight(1f).height(if (isScrubFocused) 6.dp else 4.dp).clip(CircleShape),
                            )
                            Spacer(Modifier.width(10.dp))
                            Text("LIVE", color = Color(0xFFEF4444), fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        Spacer(Modifier.height(8.dp))
                    }

                    // Synchronous horizontalScroll Row so Play/Pause is ALWAYS composed on frame 1!
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState())
                            .focusGroup(),
                    ) {
                        TvPillButton("", accentColor, icon = Icons.Rounded.Replay10, compact = true) {
                            if (request.isLive) {
                                seekLiveBy(-10_000L)
                            } else {
                                scheduleVodSeek(-10_000L)
                            }
                            wakeControls()
                        }
                        TvPillButton(
                            label = if (isPlaying) "Pause" else "Play",
                            icon = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                            selected = true,
                            accentColor = accentColor,
                            compact = true,
                            modifier = Modifier.focusRequester(playPauseFocusRequester),
                            onClick = {
                                if (player.isPlaying) player.pause() else player.play()
                                wakeControls()
                            },
                        )
                        TvPillButton("", accentColor, icon = Icons.Rounded.Forward10, compact = true) {
                            if (request.isLive) {
                                seekLiveBy(10_000L)
                            } else {
                                scheduleVodSeek(10_000L)
                            }
                            wakeControls()
                        }
                        if (request.isLive) {
                            TvPillButton("Live Edge", accentColor, icon = Icons.Rounded.Refresh, compact = true) {
                                jumpToLiveEdge()
                                wakeControls()
                            }
                            TvPillButton(
                                label = "Low Latency",
                                icon = Icons.Rounded.AutoAwesome,
                                selected = liveLowLatency,
                                accentColor = Color(0xFF10B981),
                                compact = true,
                            ) {
                                val next = !liveLowLatency
                                liveLowLatency = next
                                skipToast = if (next) {
                                    "Low Latency ON — closer to live (may buffer more)"
                                } else {
                                    "Low Latency OFF — smoother buffer"
                                }
                                wakeControls()
                            }
                            TvPillButton(
                                label = if (liveSpeeds[liveSpeedIdx] == 1.0f) "1x" else "${liveSpeeds[liveSpeedIdx]}x",
                                accentColor = accentColor,
                                icon = Icons.Rounded.Speed,
                                compact = true,
                            ) {
                                liveSpeedIdx = (liveSpeedIdx + 1) % liveSpeeds.size
                                player.setPlaybackSpeed(liveSpeeds[liveSpeedIdx])
                                skipToast = if (liveSpeeds[liveSpeedIdx] > 1.0f) {
                                    "Catch-up speed ${liveSpeeds[liveSpeedIdx]}x"
                                } else {
                                    "Normal speed 1x"
                                }
                                wakeControls()
                            }
                        }
                        Box(
                            modifier = Modifier
                                .padding(horizontal = 2.dp)
                                .width(1.dp)
                                .height(18.dp)
                                .background(Color.White.copy(alpha = 0.16f)),
                        )
                        TvPillButton(aspectLabels[aspectModeIdx], accentColor, icon = Icons.Rounded.AspectRatio, compact = true) {
                            aspectModeIdx = (aspectModeIdx + 1) % resizeModes.size
                            wakeControls()
                        }
                        if (!request.isLive) {
                            TvPillButton(
                                label = if (speeds[speedIdx] == 1.0f) "1x" else "${speeds[speedIdx]}x",
                                accentColor = accentColor,
                                icon = Icons.Rounded.Speed,
                                compact = true,
                            ) {
                                speedIdx = (speedIdx + 1) % speeds.size
                                player.setPlaybackSpeed(speeds[speedIdx])
                                wakeControls()
                            }
                        }
                        eligibleSkipSegment?.takeUnless { upNextTriggered && it.first == "outro-next" }?.let { (segKey, _, targetSec) ->
                            TvPillButton(
                                label = compactSkipRowLabel(segKey),
                                accentColor = accentColor,
                                icon = Icons.Rounded.SkipNext,
                                selected = true,
                                compact = true,
                            ) {
                                executeSkipSegment(segKey, targetSec)
                            }
                        }
                        if (request.nextEpisode != null) {
                            TvPillButton(
                                label = if (upNextTriggered) "Play Next Ep" else "Next Ep",
                                accentColor = accentColor,
                                icon = Icons.Rounded.SkipNext,
                                selected = upNextTriggered,
                                compact = true,
                            ) {
                                if (!autoMarkedWatched && !currentRequest.isLive && durMs > 60_000L && posMs.toFloat() / durMs.toFloat() >= 0.60f) {
                                    autoMarkedWatched = true
                                    currentOnMarkWatched()
                                }
                                transitioningToNext = true
                                upNextFloatingVisible = false
                                currentOnPlayNext()
                            }
                        }
                        if (supportsXRay) {
                            TvPillButton("X-Ray", Color(0xFFA78BFA), icon = Icons.Rounded.AutoAwesome, compact = true) {
                                launchXRay()
                            }
                        }
                        TvPillButton("Audio / Subs", accentColor, icon = Icons.Rounded.ClosedCaption, compact = true) {
                            showTracksDrawer = true
                            showSourcesDrawer = false
                            showXRayDrawer = false
                            wakeControls()
                        }
                        if (request.streams.size > 1) {
                            TvPillButton("Sources (${request.streams.size})", accentColor, icon = Icons.Rounded.Layers, compact = true) {
                                showSourcesDrawer = true
                                showTracksDrawer = false
                                showXRayDrawer = false
                                wakeControls()
                            }
                        }
                    }
                }
            }
        }

        // Skip Intro / Outro / Post-Credits floating pill (auto-hides after 12s and remains in playback controls row)
        if (skipSegmentVisible) {
            eligibleSkipSegment?.let { (segKey, label, targetSec) ->
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 28.dp, bottom = 36.dp)
                        .focusGroup(),
                ) {
                    TvPillButton(
                        label = label,
                        icon = Icons.Rounded.SkipNext,
                        selected = true,
                        accentColor = accentColor,
                        compact = false,
                        modifier = Modifier.focusRequester(skipSegmentFocusRequester),
                        onClick = { executeSkipSegment(segKey, targetSec) },
                    )
                    TvPillButton(
                        label = "",
                        icon = Icons.Rounded.Close,
                        accentColor = CitadelColors.TextSecondary,
                        compact = true,
                        onClick = { hiddenFloatingSkipKeys = hiddenFloatingSkipKeys + segKey },
                    )
                }
            }
        }

        // Up Next floating card (pops up automatically at credits, auto-hides after 12s into the playback controls row)
        val nextEpCard = request.nextEpisode
        if (upNextVisible && nextEpCard != null) {
            Column(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 28.dp, bottom = 36.dp)
                    .width(300.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(Color(0xEB111118))
                    .border(1.dp, accentColor.copy(alpha = 0.55f), RoundedCornerShape(16.dp))
                    .padding(14.dp)
                    .focusGroup(),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        "UP NEXT",
                        color = accentColor,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Black,
                    )
                    if (request.nextEpisodePrefetched) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .background(Color(0x3310B981))
                                .border(1.dp, Color(0x6634D399), RoundedCornerShape(50))
                                .padding(horizontal = 7.dp, vertical = 2.dp),
                        ) {
                            Text("Ready", color = Color(0xFF6EE7B7), fontSize = 9.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    "S${"%02d".format(nextEpCard.season)}E${"%02d".format(nextEpCard.episode)}${if (nextEpCard.name.isNotBlank()) " · ${nextEpCard.name}" else ""}",
                    color = Color.White,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                nextEpCard.overview?.takeIf { it.isNotBlank() }?.let { ov ->
                    Spacer(Modifier.height(3.dp))
                    Text(
                        ov,
                        color = CitadelColors.TextSecondary,
                        fontSize = 10.5.sp,
                        lineHeight = 14.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TvPillButton(
                        label = "Play Next",
                        icon = Icons.Rounded.SkipNext,
                        selected = true,
                        accentColor = accentColor,
                        compact = true,
                        modifier = Modifier.focusRequester(upNextFocusRequester).weight(1f),
                        onClick = {
                            if (!autoMarkedWatched && !currentRequest.isLive && durMs > 60_000L && posMs.toFloat() / durMs.toFloat() >= 0.60f) {
                                autoMarkedWatched = true
                                currentOnMarkWatched()
                            }
                            transitioningToNext = true
                            upNextFloatingVisible = false
                            currentOnPlayNext()
                        },
                    )
                    TvPillButton(
                        label = "Hide",
                        accentColor = CitadelColors.TextSecondary,
                        compact = true,
                        onClick = {
                            upNextFloatingVisible = false
                            upNextAutoHidden = true
                            runCatching { rootFocusRequester.requestFocus() }
                        },
                    )
                }
            }
        }

        // Audio / Subtitle Picker Drawer (Single playback button -> 2 clean tabs: Audio & Subtitles)
        if (showTracksDrawer) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .fillMaxHeight()
                    .width(390.dp)
                    .background(Color(0xF5101016))
                    .border(1.dp, CitadelColors.Border)
                    .focusGroup()
                    .padding(20.dp),
            ) {
                Column {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Audio & Subtitles", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        TvPillButton("Done", accentColor, compact = true) {
                            showTracksDrawer = false
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth().focusGroup(),
                    ) {
                        val subTotalCount = (filteredSubs.count { !it.isOff } + filteredExternalSubs.size)
                        TvPillButton(
                            label = "Audio (${filteredAudio.size})",
                            accentColor = accentColor,
                            selected = tracksDrawerTab == "audio",
                            compact = true,
                            modifier = Modifier.weight(1f),
                        ) {
                            tracksDrawerTab = "audio"
                        }
                        TvPillButton(
                            label = "Subtitles ($subTotalCount)",
                            accentColor = accentColor,
                            selected = tracksDrawerTab == "subtitles",
                            compact = true,
                            modifier = Modifier.weight(1f).focusRequester(tracksDrawerFocusRequester),
                        ) {
                            tracksDrawerTab = "subtitles"
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (tracksDrawerTab == "audio") {
                            item {
                                val syncLabel = when {
                                    audioSyncOffsetMs == 0L -> "In Sync (0 ms)"
                                    audioSyncOffsetMs > 0L -> "+${audioSyncOffsetMs} ms (Audio Delayed)"
                                    else -> "${audioSyncOffsetMs} ms (Audio Earlier)"
                                }
                                Text("AUDIO SYNC", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    syncLabel,
                                    color = if (audioSyncOffsetMs == 0L) Color(0xFF6EE7B7) else Color.White,
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    "Audio early? Tap + · Audio late? Tap -",
                                    color = CitadelColors.TextMuted,
                                    fontSize = 10.sp,
                                )
                                Spacer(Modifier.height(6.dp))
                                LazyRow(
                                    contentPadding = PaddingValues(vertical = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    item {
                                        TvPillButton("-100ms", accentColor, compact = true) {
                                            audioSyncOffsetMs = (audioSyncOffsetMs - 100L).coerceIn(-1500L, 1500L)
                                            audioSyncOffsetRef.set(audioSyncOffsetMs)
                                        }
                                    }
                                    item {
                                        TvPillButton("-25ms", accentColor, compact = true) {
                                            audioSyncOffsetMs = (audioSyncOffsetMs - 25L).coerceIn(-1500L, 1500L)
                                            audioSyncOffsetRef.set(audioSyncOffsetMs)
                                        }
                                    }
                                    item {
                                        TvPillButton("Reset", accentColor, selected = audioSyncOffsetMs == 0L, compact = true) {
                                            audioSyncOffsetMs = 0L
                                            audioSyncOffsetRef.set(0L)
                                        }
                                    }
                                    item {
                                        TvPillButton("+25ms", accentColor, compact = true) {
                                            audioSyncOffsetMs = (audioSyncOffsetMs + 25L).coerceIn(-1500L, 1500L)
                                            audioSyncOffsetRef.set(audioSyncOffsetMs)
                                        }
                                    }
                                    item {
                                        TvPillButton("+100ms", accentColor, compact = true) {
                                            audioSyncOffsetMs = (audioSyncOffsetMs + 100L).coerceIn(-1500L, 1500L)
                                            audioSyncOffsetRef.set(audioSyncOffsetMs)
                                        }
                                    }
                                }
                            }
                            item {
                                Spacer(Modifier.height(6.dp))
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text("AUDIO TRACKS", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    if (hiddenAudioCount > 0 || showAllAudio) {
                                        TvPillButton(
                                            label = if (showAllAudio) "Preferred Only" else "Show All (+$hiddenAudioCount)",
                                            accentColor = accentColor,
                                            compact = true,
                                        ) { showAllAudio = !showAllAudio }
                                    }
                                }
                            }
                            items(filteredAudio, key = { it.id }) { ch ->
                                TvPillButton(ch.label, accentColor, selected = ch.selected, modifier = Modifier.fillMaxWidth()) {
                                    val grp = player.currentTracks.groups.getOrNull(ch.groupIndex)?.mediaTrackGroup ?: return@TvPillButton
                                    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                                        .setOverrideForType(TrackSelectionOverride(grp, ch.trackIndex))
                                        .build()
                                    showTracksDrawer = false
                                }
                            }
                        } else {
                            // SUBTITLES TAB: Sync + Accessible Style/Size/Text/Opacity right at the top, then tracks!
                            if (activeExternalSub != null) {
                                item {
                                    val syncSummary = buildString {
                                        append(formatSubtitleOffset(sidecarOffsetMs))
                                        val statusLabel = sidecarSyncMethod
                                        if (!statusLabel.isNullOrBlank()) {
                                            append(" · ")
                                            append(statusLabel)
                                        }
                                        if (sidecarSpeedScale != 1.0) append(" · FPS Corrected")
                                    }
                                    Text("SUBTITLE SYNC", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        "Offset: $syncSummary",
                                        color = if (sidecarAutoSynced) Color(0xFF6EE7B7) else Color.White,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                    Spacer(Modifier.height(6.dp))
                                    LazyRow(
                                        contentPadding = PaddingValues(vertical = 4.dp),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        item {
                                            TvPillButton(
                                                label = if (sidecarAutoSynced) "Re-Sync" else "Auto-Sync",
                                                accentColor = Color(0xFF10B981),
                                                selected = !sidecarAutoSynced && sidecarSyncMethod != null,
                                                compact = true,
                                            ) {
                                                sidecarAutoSynced = false
                                                sidecarSyncMethod = "Listening to dialogue..."
                                                sidecarAutoSync.reset()
                                                audioSyncEngine.reset()
                                                sidecarSyncTrigger++
                                                skipToast = "Listening for dialogue to auto-sync..."
                                            }
                                        }
                                        item { TvPillButton("-5s", accentColor, compact = true) { sidecarOffsetMs -= 5_000L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                        item { TvPillButton("-1s", accentColor, compact = true) { sidecarOffsetMs -= 1_000L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                        item { TvPillButton("-0.25s", accentColor, compact = true) { sidecarOffsetMs -= 250L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                        item { TvPillButton("Reset", accentColor, selected = sidecarOffsetMs == 0L, compact = true) { sidecarOffsetMs = 0L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                        item { TvPillButton("+0.25s", accentColor, compact = true) { sidecarOffsetMs += 250L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                        item { TvPillButton("+1s", accentColor, compact = true) { sidecarOffsetMs += 1_000L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                        item { TvPillButton("+5s", accentColor, compact = true) { sidecarOffsetMs += 5_000L; sidecarAutoSynced = false; sidecarSyncMethod = "Manual" } }
                                    }
                                    Spacer(Modifier.height(6.dp))
                                }
                            }
                            item {
                                val drawerBgPct = if (appearance.subtitleBgStyle == "none") 0 else appearance.subtitleBgOpacityPct.coerceIn(0, 100)
                                var opacityBarFocused by remember { mutableStateOf(false) }
                                fun setDrawerBgOpacity(nextPct: Int) {
                                    val clamped = nextPct.coerceIn(0, 100)
                                    onUpdateAppearance {
                                        it.copy(
                                            subtitleBgOpacityPct = clamped,
                                            subtitleBgStyle = when {
                                                clamped == 0 -> "none"
                                                it.subtitleBgStyle == "none" -> "semi"
                                                else -> it.subtitleBgStyle
                                            },
                                        )
                                    }
                                }
                                val textColors = listOf(
                                    "#ffffff" to "White",
                                    "#fde047" to "Yellow",
                                    "#fbbf24" to "Amber",
                                    "#67e8f9" to "Cyan",
                                    "#86efac" to "Mint",
                                    "#f9a8d4" to "Rose",
                                    "#d4d4d8" to "Silver",
                                )
                                val bgPresets = listOf(
                                    "#000000" to "Black",
                                    "#18181b" to "Charcoal",
                                    "#334155" to "Slate",
                                    "#0f172a" to "Navy",
                                    "#1e1b4b" to "Indigo",
                                    "#052e16" to "Forest",
                                    "#450a0a" to "Burgundy",
                                    "#292524" to "Espresso",
                                    "#ffffff" to "White",
                                )
                                Text("SUBTITLE TEXT & SIZE", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                Spacer(Modifier.height(4.dp))
                                LazyRow(
                                    contentPadding = PaddingValues(vertical = 3.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    items(
                                        listOf("xs" to "XS", "sm" to "S", "md" to "M", "lg" to "L", "xl" to "XL", "xxl" to "XXL"),
                                        key = { "drw-sz-${it.first}" },
                                    ) { (id, label) ->
                                        TvPillButton(
                                            label = label,
                                            accentColor = accentColor,
                                            selected = appearance.subtitleSize.equals(id, true),
                                            compact = true,
                                        ) {
                                            onUpdateAppearance { it.copy(subtitleSize = id) }
                                        }
                                    }
                                }
                                Spacer(Modifier.height(4.dp))
                                LazyRow(
                                    contentPadding = PaddingValues(vertical = 3.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    items(textColors, key = { "drw-fg-${it.first}" }) { (hex, label) ->
                                        val c = runCatching { Color(AndroidColor.parseColor(hex)) }.getOrDefault(accentColor)
                                        TvPillButton(
                                            label = label,
                                            accentColor = c,
                                            selected = appearance.subtitleTextColor.equals(hex, true),
                                            compact = true,
                                        ) {
                                            onUpdateAppearance { it.copy(subtitleTextColor = hex) }
                                        }
                                    }
                                }
                                Spacer(Modifier.height(10.dp))
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text("BACKGROUND OPACITY", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    Text(
                                        "$drawerBgPct%",
                                        color = if (opacityBarFocused) accentColor else Color.White,
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                                Spacer(Modifier.height(4.dp))
                                // Interactive D-pad slider: focus and press Left / Right for 5% steps
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(if (opacityBarFocused) Color(0x28FFFFFF) else Color(0x14FFFFFF))
                                        .border(
                                            width = if (opacityBarFocused) 1.5.dp else 1.dp,
                                            color = if (opacityBarFocused) accentColor else Color.White.copy(alpha = 0.14f),
                                            shape = RoundedCornerShape(10.dp),
                                        )
                                        .onFocusChanged { opacityBarFocused = it.isFocused }
                                        .onPreviewKeyEvent { evt ->
                                            if (evt.type == KeyEventType.KeyDown && opacityBarFocused) {
                                                when (evt.nativeKeyEvent.keyCode) {
                                                    AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                                        setDrawerBgOpacity(drawerBgPct - 5)
                                                        return@onPreviewKeyEvent true
                                                    }
                                                    AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                                        setDrawerBgOpacity(drawerBgPct + 5)
                                                        return@onPreviewKeyEvent true
                                                    }
                                                }
                                            }
                                            false
                                        }
                                        .focusable()
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                ) {
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        LinearProgressIndicator(
                                            progress = { (drawerBgPct / 100f).coerceIn(0f, 1f) },
                                            color = accentColor,
                                            trackColor = Color.White.copy(alpha = 0.18f),
                                            modifier = Modifier.fillMaxWidth().height(6.dp).clip(CircleShape),
                                        )
                                        Text(
                                            if (opacityBarFocused) "Press Left / Right to adjust opacity" else "Focus slider & press Left / Right",
                                            color = if (opacityBarFocused) Color.White else CitadelColors.TextMuted,
                                            fontSize = 9.5.sp,
                                        )
                                    }
                                }
                                Spacer(Modifier.height(4.dp))
                                LazyRow(
                                    contentPadding = PaddingValues(vertical = 3.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    item { TvPillButton("-10%", accentColor, compact = true) { setDrawerBgOpacity(drawerBgPct - 10) } }
                                    item { TvPillButton("+10%", accentColor, compact = true) { setDrawerBgOpacity(drawerBgPct + 10) } }
                                    items(listOf(0, 50, 100), key = { "drw-op-$it" }) { pct ->
                                        TvPillButton("$pct%", accentColor, selected = drawerBgPct == pct, compact = true) {
                                            setDrawerBgOpacity(pct)
                                        }
                                    }
                                }
                                Spacer(Modifier.height(4.dp))
                                LazyRow(
                                    contentPadding = PaddingValues(vertical = 3.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    items(bgPresets, key = { "drw-bg-${it.first}" }) { (hex, label) ->
                                        val c = runCatching { Color(AndroidColor.parseColor(hex)) }.getOrDefault(accentColor)
                                        TvPillButton(
                                            label,
                                            if (hex.equals("#000000", true)) accentColor else c,
                                            selected = appearance.subtitleBgColor.equals(hex, true),
                                            compact = true,
                                        ) {
                                            onUpdateAppearance {
                                                it.copy(
                                                    subtitleBgColor = hex,
                                                    subtitleBgOpacityPct = if (it.subtitleBgStyle == "none" || it.subtitleBgOpacityPct <= 0) 62 else it.subtitleBgOpacityPct,
                                                    subtitleBgStyle = if (it.subtitleBgStyle == "none") "semi" else it.subtitleBgStyle,
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                            item {
                                Spacer(Modifier.height(10.dp))
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text("EMBEDDED SUBTITLES", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                    if (hiddenSubCount > 0 || showAllSubs) {
                                        TvPillButton(
                                            label = if (showAllSubs) "Preferred Only" else "Show All (+$hiddenSubCount)",
                                            accentColor = accentColor,
                                            compact = true,
                                        ) { showAllSubs = !showAllSubs }
                                    }
                                }
                            }
                            items(filteredSubs, key = { it.id }) { ch ->
                                val isSelected = activeExternalSub == null && ch.selected
                                TvPillButton(ch.label, accentColor, selected = isSelected, modifier = Modifier.fillMaxWidth()) {
                                    sidecarLoadJob?.cancel()
                                    audioSyncEngine.reset(clearEnabled = true)
                                    activeExternalSub = null
                                    sidecarCues = emptyList()
                                    sidecarOffsetMs = 0L
                                    sidecarAutoSynced = false
                                    sidecarSyncMethod = null
                                    userManuallyPickedSub = true
                                    val builder = player.trackSelectionParameters.buildUpon()
                                    if (ch.isOff) {
                                        builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                                    } else {
                                        val grp = player.currentTracks.groups.getOrNull(ch.groupIndex)?.mediaTrackGroup ?: return@TvPillButton
                                        builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                                            .setOverrideForType(TrackSelectionOverride(grp, ch.trackIndex))
                                    }
                                    player.trackSelectionParameters = builder.build()
                                    showTracksDrawer = false
                                }
                            }
                            if (filteredExternalSubs.isNotEmpty() || sidecarLoading || request.externalSubsLoading) {
                                item {
                                    Spacer(Modifier.height(8.dp))
                                    Text(
                                        if (sidecarLoading || request.externalSubsLoading) {
                                            "EXTERNAL SUBTITLES · Loading..."
                                        } else {
                                            "EXTERNAL SUBTITLES (${filteredExternalSubs.size})"
                                        },
                                        color = CitadelColors.TextMuted,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                                itemsIndexed(filteredExternalSubs.take(40), key = { idx, ext -> "ext-sidecar-$idx-${ext.id}" }) { _, ext ->
                                    val isSelected = activeExternalSub?.id == ext.id
                                    TvPillButton(
                                        label = ext.label.ifBlank { ext.lang.uppercase() },
                                        accentColor = accentColor,
                                        selected = isSelected,
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        selectExternalSubtitle(ext, manual = true)
                                        showTracksDrawer = false
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // X-Ray Side Drawer
        if (showXRayDrawer) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .fillMaxHeight()
                    .width(380.dp)
                    .background(Color(0xF5101016))
                    .border(1.dp, CitadelColors.Border)
                    .focusGroup()
                    .padding(20.dp),
            ) {
                Column {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Rounded.AutoAwesome, null, tint = Color(0xFFA78BFA), modifier = Modifier.size(18.dp))
                            Text(if (selectedXRayActor != null) "Performer Info" else "X-Ray · Cast", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (selectedXRayActor == null && !xrayLoading) {
                                TvPillButton(
                                    label = "Rescan",
                                    accentColor = Color(0xFFA78BFA),
                                    onClick = { launchXRay() },
                                )
                            }
                            TvPillButton(
                                label = if (selectedXRayActor != null) "Back" else "Close",
                                accentColor = accentColor,
                                modifier = Modifier.focusRequester(xrayDrawerFocusRequester),
                            ) {
                                if (selectedXRayActor != null) selectedXRayActor = null else showXRayDrawer = false
                            }
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    when {
                        actorBioLoading || xrayLoading -> Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                CircularProgressIndicator(color = Color(0xFFA78BFA))
                                Text(if (actorBioLoading) "Loading profile..." else "Scanning frame & cast...", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                            }
                        }
                        selectedXRayActor != null -> {
                            val act = selectedXRayActor!!
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
                                        if (!act.profilePath.isNullOrBlank()) {
                                            AsyncImage(model = act.profilePath, contentDescription = act.name, contentScale = ContentScale.Crop, modifier = Modifier.size(72.dp).clip(RoundedCornerShape(14.dp)))
                                        }
                                        Column {
                                            Text(act.name, color = Color.White, fontWeight = FontWeight.Black, fontSize = 16.sp)
                                            listOfNotNull(act.knownForDepartment, act.birthday).joinToString(" · ").takeIf { it.isNotBlank() }?.let {
                                                Text(it, color = CitadelColors.TextSecondary, fontSize = 11.sp)
                                            }
                                        }
                                    }
                                }
                                act.biography?.takeIf { it.isNotBlank() }?.let { bio ->
                                    item { Text(bio, color = Color(0xFFE4E4E7), fontSize = 12.sp, lineHeight = 16.sp) }
                                }
                                item {
                                    Spacer(Modifier.height(6.dp))
                                    TvPillButton(
                                        label = "Open Full Profile",
                                        icon = Icons.Rounded.Person,
                                        selected = true,
                                        accentColor = accentColor,
                                        modifier = Modifier.fillMaxWidth(),
                                        onClick = { onOpenFullActorProfile(act.id) },
                                    )
                                }
                            }
                        }
                        else -> {
                            val inSceneActors = xrayResult?.actors.orEmpty()
                            val inSceneIds = inSceneActors.map { it.id }.toSet()
                            val billedCast = request.cast.filterNot { it.id in inSceneIds }
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                xrayResult?.note?.takeIf { it.isNotBlank() }?.let { note ->
                                    item(key = "xray-note") { Text(note, color = CitadelColors.TextMuted, fontSize = 10.sp) }
                                }
                                if (inSceneActors.isNotEmpty()) {
                                    item(key = "hdr-in-scene") {
                                        Text("IN THIS SCENE", color = Color(0xFFA78BFA), fontSize = 10.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 2.dp))
                                    }
                                    items(inSceneActors, key = { "scene-${it.id}-${it.name}" }) { act ->
                                        TvFocusableCard(
                                            accentColor = accentColor,
                                            modifier = Modifier.fillMaxWidth(),
                                            onClick = {
                                                if (act.id > 0) {
                                                    onOpenFullActorProfile(act.id)
                                                }
                                            },
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .padding(10.dp),
                                            ) {
                                                if (!act.profilePath.isNullOrBlank()) {
                                                    AsyncImage(model = act.profilePath, contentDescription = act.name, contentScale = ContentScale.Crop, modifier = Modifier.size(46.dp).clip(CircleShape))
                                                } else {
                                                    Box(contentAlignment = Alignment.Center, modifier = Modifier.size(46.dp).clip(CircleShape).background(Color(0xFF27272A))) {
                                                        Icon(Icons.Rounded.Person, null, tint = CitadelColors.TextMuted)
                                                    }
                                                }
                                                Column(Modifier.weight(1f)) {
                                                    Text(act.name, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    if (act.character.isNotBlank()) {
                                                        Text(act.character, color = CitadelColors.TextSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                } else if (billedCast.isNotEmpty()) {
                                    item(key = "xray-empty-scene") {
                                        Text(
                                            "No performers clearly identified in this frame — browse billed cast below.",
                                            color = CitadelColors.TextSecondary,
                                            fontSize = 11.sp,
                                        )
                                    }
                                }
                                if (billedCast.isNotEmpty()) {
                                    item(key = "hdr-full-cast") {
                                        Text(
                                            "FULL CAST",
                                            color = CitadelColors.TextMuted,
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier.padding(top = if (inSceneActors.isNotEmpty()) 8.dp else 2.dp),
                                        )
                                    }
                                    items(billedCast.take(24), key = { "cast-${it.id}-${it.name}" }) { member ->
                                        TvFocusableCard(
                                            accentColor = accentColor,
                                            modifier = Modifier.fillMaxWidth(),
                                            onClick = {
                                                if (member.id > 0) {
                                                    onOpenFullActorProfile(member.id)
                                                }
                                            },
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .padding(10.dp),
                                            ) {
                                                if (!member.profilePath.isNullOrBlank()) {
                                                    AsyncImage(model = member.profilePath, contentDescription = member.name, contentScale = ContentScale.Crop, modifier = Modifier.size(46.dp).clip(CircleShape))
                                                } else {
                                                    Box(contentAlignment = Alignment.Center, modifier = Modifier.size(46.dp).clip(CircleShape).background(Color(0xFF27272A))) {
                                                        Icon(Icons.Rounded.Person, null, tint = CitadelColors.TextMuted)
                                                    }
                                                }
                                                Column(Modifier.weight(1f)) {
                                                    Text(member.name, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    member.character?.takeIf { it.isNotBlank() }?.let { ch ->
                                                        Text(ch, color = CitadelColors.TextSecondary, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                if (inSceneActors.isEmpty() && billedCast.isEmpty()) {
                                    item(key = "xray-no-cast") {
                                        Text("No cast info available for this title.", color = CitadelColors.TextSecondary, fontSize = 12.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Sources Picker Drawer
        if (showSourcesDrawer) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .fillMaxHeight()
                    .width(420.dp)
                    .background(Color(0xF5101016))
                    .border(1.dp, CitadelColors.Border)
                    .focusGroup()
                    .padding(20.dp),
            ) {
                Column {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Switch Source", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        TvPillButton("Close", accentColor, modifier = Modifier.focusRequester(sourcesDrawerFocusRequester)) {
                            showSourcesDrawer = false
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(request.streams) { stream ->
                            val active = stream.url == currentUrl
                            TvPillButton(
                                label = listOfNotNull(stream.badges.resolution, stream.addonName, stream.cleanTitle).joinToString(" · ").ifBlank { stream.rawTitle },
                                selected = active,
                                accentColor = accentColor,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = {
                                    showSourcesDrawer = false
                                    if (!stream.url.isNullOrBlank()) currentUrl = stream.url else onSwitchSource(stream)
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun formatMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val h = totalSec / 3600L
    val m = (totalSec % 3600L) / 60L
    val s = totalSec % 60L
    return if (h > 0L) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

private fun formatEndsAt(
    positionMs: Long,
    durationMs: Long,
    speed: Float,
    nowMs: Long,
    clock24h: Boolean,
): String? {
    if (durationMs <= 0L || positionMs < 0L) return null
    val safeSpeed = if (speed.isFinite() && speed > 0f) speed.coerceIn(0.25f, 4.0f) else 1.0f
    val remainingMs = (((durationMs - positionMs).coerceAtLeast(0L)) / safeSpeed).toLong()
    val endMs = nowMs + remainingMs
    val pattern = if (clock24h) "HH:mm" else "h:mm a"
    return SimpleDateFormat(pattern, Locale.getDefault()).format(Date(endMs))
}
