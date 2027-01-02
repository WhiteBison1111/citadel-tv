package com.normandytv.app.player

import android.net.Uri
import android.view.Gravity
import android.view.TextureView
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.VolumeOff
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.GridView
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import com.normandytv.app.data.SportsMultiViewSlot
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvPillButton
import kotlinx.coroutines.delay

@OptIn(UnstableApi::class)
@Composable
fun SportsMultiViewScreen(
    slots: List<SportsMultiViewSlot>,
    accentColor: Color,
    onOpenFullscreen: (SportsMultiViewSlot) -> Unit,
    onRemoveSlot: (String) -> Unit,
    onAddGame: () -> Unit,
    onClearAll: () -> Unit,
    onClose: () -> Unit,
) {
    BackHandler { onClose() }

    var activeAudioId by remember { mutableStateOf(slots.firstOrNull()?.id) }
    var mutedAll by remember { mutableStateOf(false) }
    val firstTileFocusRequester = remember { FocusRequester() }

    LaunchedEffect(slots) {
        if (slots.isEmpty()) {
            onClose()
            return@LaunchedEffect
        }
        if (activeAudioId == null || slots.none { it.id == activeAudioId }) {
            activeAudioId = slots.first().id
        }
    }

    LaunchedEffect(Unit) {
        repeat(6) {
            withFrameNanos { }
            if (runCatching { firstTileFocusRequester.requestFocus() }.isSuccess) return@LaunchedEffect
        }
    }

    val activeSlot = slots.firstOrNull { it.id == activeAudioId } ?: slots.firstOrNull()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Compact TV Top Bar
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.weight(1f),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(50))
                        .background(accentColor.copy(alpha = 0.2f))
                        .border(1.dp, accentColor.copy(alpha = 0.55f), RoundedCornerShape(50))
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                ) {
                    Icon(Icons.Rounded.GridView, contentDescription = null, tint = accentColor, modifier = Modifier.size(14.dp))
                    Text(
                        "MULTI-VIEW (${slots.size}/4)",
                        color = Color.White,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Black,
                    )
                }
                Text(
                    text = if (mutedAll) "All Muted · Press OK on a game to listen"
                    else "Audio: ${activeSlot?.title ?: "None"} · Press OK on any game to switch audio",
                    color = CitadelColors.TextSecondary,
                    fontSize = 11.5.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (activeSlot != null) {
                    TvPillButton(
                        label = "Fullscreen",
                        icon = Icons.Rounded.Fullscreen,
                        accentColor = accentColor,
                        compact = true,
                        onClick = { onOpenFullscreen(activeSlot) },
                    )
                    TvPillButton(
                        label = "Remove",
                        icon = Icons.Rounded.Delete,
                        accentColor = CitadelColors.Rose,
                        compact = true,
                        onClick = { onRemoveSlot(activeSlot.id) },
                    )
                }
                TvPillButton(
                    label = if (mutedAll) "Unmute" else "Mute All",
                    icon = if (mutedAll) Icons.AutoMirrored.Rounded.VolumeUp else Icons.AutoMirrored.Rounded.VolumeOff,
                    accentColor = accentColor,
                    selected = mutedAll,
                    compact = true,
                    onClick = { mutedAll = !mutedAll },
                )
                if (slots.size < 4) {
                    TvPillButton(
                        label = "Add Game",
                        icon = Icons.Rounded.Add,
                        accentColor = CitadelColors.Emerald,
                        compact = true,
                        onClick = onAddGame,
                    )
                }
                TvPillButton(
                    label = "Clear",
                    icon = Icons.Rounded.Close,
                    accentColor = CitadelColors.Rose,
                    compact = true,
                    onClick = onClearAll,
                )
                TvPillButton(
                    label = "Back",
                    icon = Icons.AutoMirrored.Rounded.ArrowBack,
                    accentColor = accentColor,
                    compact = true,
                    onClick = onClose,
                )
            }
        }

        // Responsive Multi-View Video Grid (1x1, 1x2, or 2x2)
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (slots.size) {
                1 -> {
                    val slot = slots[0]
                    key(slot.id) {
                        MultiViewVideoTile(
                            slot = slot,
                            isAudioActive = !mutedAll && activeAudioId == slot.id,
                            accentColor = accentColor,
                            modifier = Modifier
                                .fillMaxSize()
                                .focusRequester(firstTileFocusRequester),
                            onSelectAudio = {
                                activeAudioId = slot.id
                                mutedAll = false
                            },
                        )
                    }
                }
                2 -> {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        slots.forEachIndexed { idx, slot ->
                            key(slot.id) {
                                MultiViewVideoTile(
                                    slot = slot,
                                    isAudioActive = !mutedAll && activeAudioId == slot.id,
                                    accentColor = accentColor,
                                    modifier = Modifier
                                        .weight(1f)
                                        .fillMaxHeight()
                                        .then(if (idx == 0) Modifier.focusRequester(firstTileFocusRequester) else Modifier),
                                    onSelectAudio = {
                                        activeAudioId = slot.id
                                        mutedAll = false
                                    },
                                )
                            }
                        }
                    }
                }
                else -> {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                        ) {
                            slots.take(2).forEachIndexed { idx, slot ->
                                key(slot.id) {
                                    MultiViewVideoTile(
                                        slot = slot,
                                        isAudioActive = !mutedAll && activeAudioId == slot.id,
                                        accentColor = accentColor,
                                        modifier = Modifier
                                            .weight(1f)
                                            .fillMaxHeight()
                                            .then(if (idx == 0) Modifier.focusRequester(firstTileFocusRequester) else Modifier),
                                        onSelectAudio = {
                                            activeAudioId = slot.id
                                            mutedAll = false
                                        },
                                    )
                                }
                            }
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                        ) {
                            val bottomSlots = slots.drop(2).take(2)
                            bottomSlots.forEach { slot ->
                                key(slot.id) {
                                    MultiViewVideoTile(
                                        slot = slot,
                                        isAudioActive = !mutedAll && activeAudioId == slot.id,
                                        accentColor = accentColor,
                                        modifier = Modifier.weight(1f).fillMaxHeight(),
                                        onSelectAudio = {
                                            activeAudioId = slot.id
                                            mutedAll = false
                                        },
                                    )
                                }
                            }
                            if (bottomSlots.size == 1) {
                                AddGameTilePlaceholder(
                                    accentColor = accentColor,
                                    modifier = Modifier.weight(1f).fillMaxHeight(),
                                    onClick = onAddGame,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AddGameTilePlaceholder(
    accentColor: Color,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .clip(shape)
            .background(Color(0xFF121218))
            .border(
                width = if (focused) 3.dp else 1.dp,
                color = if (focused) accentColor else CitadelColors.Border,
                shape = shape,
            )
            .onFocusChanged { focused = it.isFocused }
            .clickable(onClick = onClick)
            .focusable(),
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                Icons.Rounded.Add,
                contentDescription = "Add 4th game",
                tint = if (focused) accentColor else CitadelColors.TextSecondary,
                modifier = Modifier.size(34.dp),
            )
            Text(
                "Add 4th Live Game",
                color = if (focused) Color.White else CitadelColors.TextSecondary,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun MultiViewVideoTile(
    slot: SportsMultiViewSlot,
    isAudioActive: Boolean,
    accentColor: Color,
    modifier: Modifier = Modifier,
    onSelectAudio: () -> Unit,
) {
    val context = LocalContext.current
    var focused by remember { mutableStateOf(false) }
    var isBuffering by remember { mutableStateOf(true) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var retryCount by remember { mutableIntStateOf(0) }
    var videoAspect by remember { mutableStateOf(16f / 9f) }

    val exoPlayer = remember(slot.id, slot.url) {
        val dataSourceFactory = OkHttpDataSource.Factory(SharedPlaybackOkHttpClient)
            .setUserAgent("CitadelTV/2.1 (AndroidTV)")
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(2_000, 8_000, 1_000, 2_000)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
        val renderersFactory = DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true)

        ExoPlayer.Builder(context, renderersFactory)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setLoadControl(loadControl)
            .build()
            .apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(),
                    false,
                )
                volume = if (isAudioActive) 1f else 0f
                val lowerUrl = slot.url.lowercase()
                val mime = when {
                    lowerUrl.contains(".m3u8") || lowerUrl.contains("m3u8") -> MimeTypes.APPLICATION_M3U8
                    lowerUrl.contains(".mpd") -> MimeTypes.APPLICATION_MPD
                    else -> null
                }
                val itemBuilder = MediaItem.Builder().setUri(Uri.parse(slot.url))
                if (mime != null) itemBuilder.setMimeType(mime)
                setMediaItem(itemBuilder.build())
                playWhenReady = true
                prepare()
            }
    }

    LaunchedEffect(exoPlayer, isAudioActive) {
        exoPlayer.volume = if (isAudioActive) 1f else 0f
    }

    LaunchedEffect(errorText, retryCount) {
        if (errorText != null && retryCount < 2) {
            delay(2_500L)
            retryCount += 1
            errorText = null
            isBuffering = true
            exoPlayer.prepare()
            exoPlayer.playWhenReady = true
        }
    }

    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                isBuffering = playbackState == Player.STATE_BUFFERING || playbackState == Player.STATE_IDLE
                if (playbackState == Player.STATE_READY) {
                    errorText = null
                }
            }

            override fun onVideoSizeChanged(videoSize: VideoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    videoAspect = (videoSize.width * videoSize.pixelWidthHeightRatio) / videoSize.height.toFloat()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                isBuffering = false
                errorText = error.errorCodeName.replace("ERROR_CODE_", "").replace('_', ' ')
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            exoPlayer.removeListener(listener)
            exoPlayer.release()
        }
    }

    val shape = RoundedCornerShape(14.dp)
    val borderColor = when {
        focused -> accentColor
        isAudioActive -> CitadelColors.Emerald
        else -> CitadelColors.Border
    }
    val borderWidth = when {
        focused -> 3.dp
        isAudioActive -> 2.dp
        else -> 1.dp
    }

    Box(
        modifier = modifier
            .clip(shape)
            .background(Color(0xFF09090D))
            .border(width = borderWidth, color = borderColor, shape = shape)
            .onFocusChanged { focused = it.isFocused }
            .clickable {
                if (errorText != null) {
                    errorText = null
                    isBuffering = true
                    exoPlayer.prepare()
                    exoPlayer.playWhenReady = true
                }
                onSelectAudio()
            }
            .focusable(),
    ) {
        AndroidView(
            factory = { ctx ->
                val aspectFrame = AspectRatioFrameLayout(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    setAspectRatio(16f / 9f)
                }
                val textureView = TextureView(ctx).apply {
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        Gravity.CENTER,
                    )
                }
                aspectFrame.addView(textureView)
                exoPlayer.setVideoTextureView(textureView)
                aspectFrame
            },
            update = { aspectFrame ->
                aspectFrame.setAspectRatio(videoAspect)
            },
            onRelease = { aspectFrame ->
                val tv = (aspectFrame.getChildAt(0) as? TextureView)
                if (tv != null) exoPlayer.clearVideoTextureView(tv)
            },
            modifier = Modifier.fillMaxSize(),
        )

        if (isBuffering && errorText == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = accentColor, modifier = Modifier.size(28.dp), strokeWidth = 2.5.dp)
            }
        }

        if (errorText != null) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xCC09090B))
                    .padding(16.dp),
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Stream interrupted", color = CitadelColors.Rose, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    Text(errorText.orEmpty(), color = CitadelColors.TextSecondary, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("Press OK to retry", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }

        // Top-Left Audio Badge
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(8.dp)
                .clip(RoundedCornerShape(50))
                .background(if (isAudioActive) CitadelColors.Emerald else Color(0xBB09090B))
                .padding(horizontal = 9.dp, vertical = 4.dp),
        ) {
            Icon(
                if (isAudioActive) Icons.AutoMirrored.Rounded.VolumeUp else Icons.AutoMirrored.Rounded.VolumeOff,
                contentDescription = null,
                tint = if (isAudioActive) Color(0xFF09090B) else CitadelColors.TextSecondary,
                modifier = Modifier.size(12.dp),
            )
            Text(
                text = if (isAudioActive) "AUDIO ON" else "MUTED",
                color = if (isAudioActive) Color(0xFF09090B) else CitadelColors.TextSecondary,
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Black,
            )
        }

        // Bottom Title Scrim
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Transparent, Color(0xCC000000)),
                    ),
                )
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Text(
                text = slot.title,
                color = Color.White,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!slot.subtitle.isNullOrBlank()) {
                Text(
                    text = slot.subtitle,
                    color = CitadelColors.TextSecondary,
                    fontSize = 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}
