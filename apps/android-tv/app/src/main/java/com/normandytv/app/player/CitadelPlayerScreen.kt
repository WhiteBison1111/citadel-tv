package com.normandytv.app.player

import android.net.Uri
import android.view.KeyEvent as AndroidKeyEvent
import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AspectRatio
import androidx.compose.material.icons.rounded.ClosedCaption
import androidx.compose.material.icons.rounded.FastForward
import androidx.compose.material.icons.rounded.FastRewind
import androidx.compose.material.icons.rounded.Layers
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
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
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.normandytv.app.data.MediaSegment
import com.normandytv.app.data.PlaybackRequest
import com.normandytv.app.data.ResolvedStream
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvPillButton
import kotlinx.coroutines.delay

private data class TrackChoice(
    val id: String,
    val label: String,
    val groupIndex: Int,
    val trackIndex: Int,
    val selected: Boolean,
    val isOff: Boolean = false,
)

@OptIn(UnstableApi::class)
@Composable
fun CitadelPlayerScreen(
    request: PlaybackRequest,
    preferredAudioLang: String,
    preferredSubLang: String,
    accentColor: Color,
    onProgressSave: (positionSec: Int, durationSec: Int) -> Unit,
    onSwitchSource: (ResolvedStream) -> Unit,
    onClose: () -> Unit,
) {
    val context = LocalContext.current
    var currentUrl by remember(request.url) { mutableStateOf(request.url) }
    var isPlaying by remember { mutableStateOf(true) }
    var isBuffering by remember { mutableStateOf(true) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var posMs by remember { mutableLongStateOf(0L) }
    var durMs by remember { mutableLongStateOf(0L) }
    var controlsVisible by remember { mutableStateOf(true) }
    var lastInteractionMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var aspectModeIdx by remember { mutableIntStateOf(0) } // 0=FIT, 1=ZOOM, 2=FILL
    var speedIdx by remember { mutableIntStateOf(1) } // 0.75, 1.0, 1.25, 1.5, 2.0
    var showTracksDrawer by remember { mutableStateOf(false) }
    var showSourcesDrawer by remember { mutableStateOf(false) }
    var audioChoices by remember { mutableStateOf<List<TrackChoice>>(emptyList()) }
    var subChoices by remember { mutableStateOf<List<TrackChoice>>(emptyList()) }
    var skipToast by remember { mutableStateOf<String?>(null) }
    var skippedSponsorKeys by remember { mutableStateOf<Set<String>>(emptySet()) }

    val rootFocusRequester = remember { FocusRequester() }
    val playPauseFocusRequester = remember { FocusRequester() }
    val tracksDrawerFocusRequester = remember { FocusRequester() }
    val sourcesDrawerFocusRequester = remember { FocusRequester() }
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

    val player = remember {
        val renderersFactory = DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 2_000, 4_000)
            .build()
        ExoPlayer.Builder(context, renderersFactory)
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            .setLoadControl(loadControl)
            .build()
    }

    fun buildMediaItem(url: String): MediaItem {
        val builder = MediaItem.Builder().setUri(Uri.parse(url))
        val subConfigs = request.externalSubtitles.mapNotNull { sub ->
            if (sub.url.isBlank()) return@mapNotNull null
            val mime = if (sub.url.contains(".srt", true)) MimeTypes.APPLICATION_SUBRIP else MimeTypes.TEXT_VTT
            MediaItem.SubtitleConfiguration.Builder(Uri.parse(sub.url))
                .setMimeType(mime)
                .setLanguage(sub.lang)
                .setLabel(sub.label)
                .build()
        }
        if (subConfigs.isNotEmpty()) builder.setSubtitleConfigurations(subConfigs)
        return builder.build()
    }

    fun refreshTrackLists(tracks: Tracks) {
        val aList = mutableListOf<TrackChoice>()
        val sList = mutableListOf(TrackChoice("off", "Off", -1, -1, !tracks.groups.any { it.type == C.TRACK_TYPE_TEXT && it.isSelected }, true))
        tracks.groups.forEachIndexed { gIdx, group ->
            for (tIdx in 0 until group.length) {
                val fmt = group.getTrackFormat(tIdx)
                val label = listOfNotNull(
                    fmt.label,
                    fmt.language?.uppercase(),
                    fmt.sampleMimeType?.substringAfter('/'),
                ).joinToString(" · ").ifBlank { "Track ${tIdx + 1}" }
                if (group.type == C.TRACK_TYPE_AUDIO) {
                    aList.add(TrackChoice("a-$gIdx-$tIdx", label, gIdx, tIdx, group.isTrackSelected(tIdx)))
                } else if (group.type == C.TRACK_TYPE_TEXT) {
                    sList.add(TrackChoice("s-$gIdx-$tIdx", label, gIdx, tIdx, group.isTrackSelected(tIdx)))
                }
            }
        }
        audioChoices = aList
        subChoices = sList
    }

    fun wakeControls() {
        controlsVisible = true
        lastInteractionMs = System.currentTimeMillis()
    }

    LaunchedEffect(currentUrl) {
        errorMsg = null
        isBuffering = true
        val params = player.trackSelectionParameters.buildUpon().apply {
            if (preferredAudioLang.isNotBlank()) setPreferredAudioLanguage(preferredAudioLang)
            if (preferredSubLang.isNotBlank()) setPreferredTextLanguage(preferredSubLang)
        }.build()
        player.trackSelectionParameters = params
        player.setMediaItem(buildMediaItem(currentUrl))
        if (!request.isLive && request.startPositionSec > 5) {
            player.seekTo(request.startPositionSec * 1000L)
        }
        player.playWhenReady = true
        player.prepare()
    }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                isBuffering = playbackState == Player.STATE_BUFFERING
                if (playbackState == Player.STATE_ENDED && !request.isLive) {
                    onProgressSave(0, (player.duration / 1000L).toInt().coerceAtLeast(0))
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onTracksChanged(tracks: Tracks) {
                refreshTrackLists(tracks)
            }

            override fun onPlayerError(error: PlaybackException) {
                errorMsg = error.localizedMessage ?: "Playback failed for this source."
                controlsVisible = true
            }
        }
        player.addListener(listener)
        onDispose {
            val posSec = (player.currentPosition / 1000L).toInt().coerceAtLeast(0)
            val durSec = (player.duration / 1000L).toInt().coerceAtLeast(0)
            if (!request.isLive && posSec > 10) {
                onProgressSave(posSec, durSec)
            }
            player.removeListener(listener)
            player.release()
        }
    }

    LaunchedEffect(player) {
        var tick = 0
        while (true) {
            delay(500L)
            posMs = player.currentPosition.coerceAtLeast(0L)
            durMs = player.duration.coerceAtLeast(0L)
            val posSec = posMs / 1000.0
            // SponsorBlock auto-skip
            request.sponsorSegments.forEach { seg ->
                val key = "${seg.category}:${seg.startSec.toInt()}"
                if (key !in skippedSponsorKeys && posSec >= seg.startSec && posSec < seg.endSec - 0.5) {
                    skippedSponsorKeys = skippedSponsorKeys + key
                    player.seekTo((seg.endSec * 1000.0).toLong())
                    skipToast = "Skipped ${seg.category}"
                }
            }
            tick++
            if (tick % 30 == 0 && !request.isLive && posMs > 10_000L && durMs > 0L) {
                onProgressSave((posMs / 1000L).toInt(), (durMs / 1000L).toInt())
            }
            if (controlsVisible && isPlaying && !showTracksDrawer && !showSourcesDrawer && errorMsg == null) {
                if (System.currentTimeMillis() - lastInteractionMs > 6500L) {
                    controlsVisible = false
                }
            }
        }
    }

    // Explicitly move D-pad focus onto the active overlay surface whenever visibility changes.
    LaunchedEffect(controlsVisible, showTracksDrawer, showSourcesDrawer, errorMsg) {
        delay(60L)
        runCatching {
            when {
                showTracksDrawer -> tracksDrawerFocusRequester.requestFocus()
                showSourcesDrawer -> sourcesDrawerFocusRequester.requestFocus()
                errorMsg != null -> retryFocusRequester.requestFocus()
                controlsVisible -> playPauseFocusRequester.requestFocus()
                else -> rootFocusRequester.requestFocus()
            }
        }
    }

    LaunchedEffect(skipToast) {
        if (skipToast != null) {
            delay(2200L)
            skipToast = null
        }
    }

    val activeSkipSegment: Pair<String, MediaSegment>? = remember(posMs, request.segments) {
        val sec = posMs / 1000.0
        val intro = request.segments?.intro
        val outro = request.segments?.outro
        when {
            intro != null && sec >= intro.startSec && sec < intro.endSec - 1.0 -> "Skip Intro" to intro
            outro != null && sec >= outro.startSec && sec < outro.endSec - 1.0 -> "Skip Outro" to outro
            else -> null
        }
    }

    val overlayActive = controlsVisible || showTracksDrawer || showSourcesDrawer || errorMsg != null

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .focusRequester(rootFocusRequester)
            .focusable(enabled = !overlayActive)
            .onPreviewKeyEvent { evt ->
                if (evt.type == KeyEventType.KeyDown) {
                    lastInteractionMs = System.currentTimeMillis()
                    val code = evt.nativeKeyEvent.keyCode
                    if (!overlayActive) {
                        when (code) {
                            AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                if (!request.isLive) player.seekTo((player.currentPosition - 10_000L).coerceAtLeast(0L))
                                wakeControls()
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                if (!request.isLive) player.seekTo(player.currentPosition + 10_000L)
                                wakeControls()
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_CENTER,
                            AndroidKeyEvent.KEYCODE_ENTER,
                            AndroidKeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
                            -> {
                                if (player.isPlaying) player.pause() else player.play()
                                wakeControls()
                                return@onPreviewKeyEvent true
                            }
                            AndroidKeyEvent.KEYCODE_DPAD_UP,
                            AndroidKeyEvent.KEYCODE_DPAD_DOWN,
                            AndroidKeyEvent.KEYCODE_MENU,
                            -> {
                                wakeControls()
                                return@onPreviewKeyEvent true
                            }
                            else -> wakeControls()
                        }
                    } else {
                        if (code == AndroidKeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                            if (player.isPlaying) player.pause() else player.play()
                            wakeControls()
                            return@onPreviewKeyEvent true
                        }
                        if (code == AndroidKeyEvent.KEYCODE_BACK) {
                            if (showTracksDrawer) {
                                showTracksDrawer = false
                                return@onPreviewKeyEvent true
                            }
                            if (showSourcesDrawer) {
                                showSourcesDrawer = false
                                return@onPreviewKeyEvent true
                            }
                        }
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
                    setBackgroundColor(android.graphics.Color.BLACK)
                    setShutterBackgroundColor(android.graphics.Color.BLACK)
                    resizeMode = resizeModes[aspectModeIdx]
                    keepScreenOn = true
                }
            },
            update = { view ->
                view.resizeMode = resizeModes[aspectModeIdx]
            },
            modifier = Modifier.fillMaxSize(),
        )

        if (isBuffering && errorMsg == null) {
            CircularProgressIndicator(
                color = accentColor,
                modifier = Modifier
                    .align(Alignment.Center)
                    .size(48.dp),
            )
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

        activeSkipSegment?.let { (label, seg) ->
            Box(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 36.dp, bottom = if (controlsVisible) 130.dp else 44.dp),
            ) {
                TvPillButton(
                    label = label,
                    icon = Icons.Rounded.SkipNext,
                    selected = true,
                    accentColor = accentColor,
                    onClick = { player.seekTo((seg.endSec * 1000.0).toLong()) },
                )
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
                        TvPillButton(
                            label = "Switch Source",
                            icon = Icons.Rounded.Layers,
                            accentColor = accentColor,
                            onClick = { showSourcesDrawer = true },
                        )
                    }
                    TvPillButton(
                        label = "Back",
                        icon = Icons.AutoMirrored.Rounded.ArrowBack,
                        accentColor = accentColor,
                        onClick = onClose,
                    )
                }
            }
        }

        AnimatedVisibility(
            visible = controlsVisible && errorMsg == null && !showTracksDrawer && !showSourcesDrawer,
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
                        .background(
                            Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent)),
                        )
                        .padding(horizontal = 32.dp, vertical = 22.dp),
                ) {
                    TvPillButton(
                        label = "Back",
                        icon = Icons.AutoMirrored.Rounded.ArrowBack,
                        accentColor = accentColor,
                        onClick = onClose,
                    )
                    Spacer(Modifier.width(16.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            request.title,
                            color = Color.White,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        request.subtitle?.takeIf { it.isNotBlank() }?.let {
                            Text(
                                it,
                                color = CitadelColors.TextSecondary,
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (request.isLive) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .background(Color(0xFFDC2626))
                                .padding(horizontal = 12.dp, vertical = 5.dp),
                        ) {
                            Text("LIVE", color = Color.White, fontWeight = FontWeight.Black, fontSize = 11.sp)
                        }
                    }
                }

                // Bottom Overlay
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomStart)
                        .background(
                            Brush.verticalGradient(listOf(Color.Transparent, Color(0xE6000000))),
                        )
                        .padding(horizontal = 32.dp, vertical = 20.dp),
                ) {
                    if (!request.isLive && durMs > 0L) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(formatMs(posMs), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.width(12.dp))
                            LinearProgressIndicator(
                                progress = { (posMs.toFloat() / durMs.toFloat()).coerceIn(0f, 1f) },
                                color = accentColor,
                                trackColor = Color.White.copy(alpha = 0.2f),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(5.dp)
                                    .clip(CircleShape),
                            )
                            Spacer(Modifier.width(12.dp))
                            Text(formatMs(durMs), color = CitadelColors.TextSecondary, fontSize = 12.sp)
                        }
                        Spacer(Modifier.height(14.dp))
                    }

                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth().focusGroup(),
                    ) {
                        if (!request.isLive) {
                            item(key = "rew") {
                                TvPillButton(
                                    label = "-10s",
                                    icon = Icons.Rounded.FastRewind,
                                    accentColor = accentColor,
                                    onClick = {
                                        player.seekTo((player.currentPosition - 10_000L).coerceAtLeast(0L))
                                        wakeControls()
                                    },
                                )
                            }
                        }
                        item(key = "playpause") {
                            TvPillButton(
                                label = if (isPlaying) "Pause" else "Play",
                                icon = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                selected = true,
                                accentColor = accentColor,
                                modifier = Modifier.focusRequester(playPauseFocusRequester),
                                onClick = {
                                    if (player.isPlaying) player.pause() else player.play()
                                    wakeControls()
                                },
                            )
                        }
                        if (!request.isLive) {
                            item(key = "fwd") {
                                TvPillButton(
                                    label = "+10s",
                                    icon = Icons.Rounded.FastForward,
                                    accentColor = accentColor,
                                    onClick = {
                                        player.seekTo(player.currentPosition + 10_000L)
                                        wakeControls()
                                    },
                                )
                            }
                        } else {
                            item(key = "synclive") {
                                TvPillButton(
                                    label = "Sync Live",
                                    icon = Icons.Rounded.Refresh,
                                    accentColor = accentColor,
                                    onClick = {
                                        player.seekToDefaultPosition()
                                        player.play()
                                        wakeControls()
                                    },
                                )
                            }
                        }
                        item(key = "aspect") {
                            TvPillButton(
                                label = aspectLabels[aspectModeIdx],
                                icon = Icons.Rounded.AspectRatio,
                                accentColor = accentColor,
                                onClick = {
                                    aspectModeIdx = (aspectModeIdx + 1) % resizeModes.size
                                    wakeControls()
                                },
                            )
                        }
                        if (!request.isLive) {
                            item(key = "speed") {
                                TvPillButton(
                                    label = "${speeds[speedIdx]}x",
                                    icon = Icons.Rounded.Speed,
                                    accentColor = accentColor,
                                    onClick = {
                                        speedIdx = (speedIdx + 1) % speeds.size
                                        player.setPlaybackSpeed(speeds[speedIdx])
                                        wakeControls()
                                    },
                                )
                            }
                        }
                        item(key = "tracks") {
                            TvPillButton(
                                label = "Audio / Subs",
                                icon = Icons.Rounded.ClosedCaption,
                                accentColor = accentColor,
                                onClick = {
                                    showTracksDrawer = true
                                    showSourcesDrawer = false
                                    wakeControls()
                                },
                            )
                        }
                        if (request.streams.size > 1) {
                            item(key = "sources") {
                                TvPillButton(
                                    label = "Sources (${request.streams.size})",
                                    icon = Icons.Rounded.Layers,
                                    accentColor = accentColor,
                                    onClick = {
                                        showSourcesDrawer = true
                                        showTracksDrawer = false
                                        wakeControls()
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }

        // Audio / Subtitle Picker Drawer
        if (showTracksDrawer) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .fillMaxHeight()
                    .width(340.dp)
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
                        TvPillButton(
                            label = "Done",
                            accentColor = accentColor,
                            modifier = Modifier.focusRequester(tracksDrawerFocusRequester),
                            onClick = { showTracksDrawer = false },
                        )
                    }
                    Spacer(Modifier.height(14.dp))
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        item {
                            Text("AUDIO TRACKS", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        items(audioChoices, key = { it.id }) { ch ->
                            TvPillButton(
                                label = ch.label,
                                selected = ch.selected,
                                accentColor = accentColor,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = {
                                    val grp = player.currentTracks.groups.getOrNull(ch.groupIndex)?.mediaTrackGroup ?: return@TvPillButton
                                    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                                        .setOverrideForType(TrackSelectionOverride(grp, ch.trackIndex))
                                        .build()
                                    showTracksDrawer = false
                                },
                            )
                        }
                        item {
                            Spacer(Modifier.height(10.dp))
                            Text("SUBTITLES", color = CitadelColors.TextMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                        items(subChoices, key = { it.id }) { ch ->
                            TvPillButton(
                                label = ch.label,
                                selected = ch.selected,
                                accentColor = accentColor,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = {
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
                                },
                            )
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
                        TvPillButton(
                            label = "Close",
                            accentColor = accentColor,
                            modifier = Modifier.focusRequester(sourcesDrawerFocusRequester),
                            onClick = { showSourcesDrawer = false },
                        )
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
                                    if (!stream.url.isNullOrBlank()) {
                                        currentUrl = stream.url
                                    } else {
                                        onSwitchSource(stream)
                                    }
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
