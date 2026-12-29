package com.normandytv.app.player

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaCrypto
import android.media.MediaFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.view.Display
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ColorInfo
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo as Media3CodecInfo
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.video.MediaCodecVideoRenderer
import androidx.media3.exoplayer.video.VideoRendererEventListener
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import java.util.ArrayList
import java.util.Locale

enum class HdrPlaybackMode(val shortLabel: String, val toastDescription: String) {
    HDR10_BRIGHT(
        shortLabel = "HDR Bright",
        toastDescription = "HDR Bright — full HDR10 without 4000-nit dimming clamp",
    ),
    HDR10_AUTO(
        shortLabel = "HDR10",
        toastDescription = "HDR10 Standard — original mastering metadata",
    ),
    SDR_TONEMAP(
        shortLabel = "SDR Bright",
        toastDescription = "SDR Bright — hardware HDR→SDR tone-mapping",
    );

    fun next(): HdrPlaybackMode = when (this) {
        HDR10_BRIGHT -> HDR10_AUTO
        HDR10_AUTO -> SDR_TONEMAP
        SDR_TONEMAP -> HDR10_BRIGHT
    }
}

/**
 * Returns true only when the display supports Dolby Vision AND the device exposes a genuine
 * hardware Dolby Vision Profile 7 decoder (`DolbyVisionProfileDvheDtb`). Note: `DvheStn` is
 * Profile 5 (NOT Profile 7) and is advertised by many TV sticks that hang on Profile 7 REMUXes.
 */
fun supportsNativeDvProfile7(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return false
    return runCatching {
        val dm = context.getSystemService(DisplayManager::class.java)
        val display = dm?.getDisplay(Display.DEFAULT_DISPLAY)
        @Suppress("DEPRECATION")
        val hdrTypes = display?.hdrCapabilities?.supportedHdrTypes
        val displayDv = hdrTypes?.contains(Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION) == true
        if (!displayDv) return@runCatching false

        val codecList = MediaCodecList(MediaCodecList.REGULAR_CODECS)
        codecList.codecInfos.any { info ->
            if (info.isEncoder) return@any false
            if (!info.supportedTypes.any { it.equals(MimeTypes.VIDEO_DOLBY_VISION, ignoreCase = true) }) {
                return@any false
            }
            val caps = runCatching { info.getCapabilitiesForType(MimeTypes.VIDEO_DOLBY_VISION) }.getOrNull()
                ?: return@any false
            caps.profileLevels?.any { pl ->
                pl.profile == MediaCodecInfo.CodecProfileLevel.DolbyVisionProfileDvheDtb
            } == true
        }
    }.getOrDefault(false)
}

internal fun isDolbyVisionProfile7Codec(codecs: String?): Boolean {
    if (codecs.isNullOrBlank()) return false
    return codecs.split(',').any { raw ->
        val token = raw.trim().lowercase(Locale.US)
        if (!token.startsWith("dvhe.") && !token.startsWith("dvh1.")) return@any false
        val parts = token.split('.')
        parts.size >= 2 && parts[1].toIntOrNull() == 7
    }
}

internal fun isDolbyVisionProfile5Codec(codecs: String?): Boolean {
    if (codecs.isNullOrBlank()) return false
    return codecs.split(',').any { raw ->
        val token = raw.trim().lowercase(Locale.US)
        if (!token.startsWith("dvhe.") && !token.startsWith("dvh1.")) return@any false
        val parts = token.split('.')
        parts.size >= 2 && parts[1].toIntOrNull() == 5
    }
}

/**
 * Rewrites Dolby Vision Profile 7 video tracks (`dvhe.07` / `dvh1.07`) to standard HDR10 HEVC
 * (`video/hevc`, `hvc1.2.4.L153.B0`, explicit BT.2020 + ST.2084 `ColorInfo`) at the extractor
 * `format()` boundary while passing all sample data directly through to Media3's `SampleQueue`
 * (zero buffering, zero byte-count mismatch risk, zero GC overhead).
 *
 * Also strips aggressive 4000-nit static `hdrStaticInfo` when [hdrMode] is [HdrPlaybackMode.HDR10_BRIGHT]
 * so mid-range and Hisense/TCL TVs don't crush midtone brightness on 4K UHD Blu-ray REMUXes.
 */
@OptIn(UnstableApi::class)
class Dv7HevcExtractorsFactory(
    private val delegate: ExtractorsFactory,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
    private val hdrMode: () -> HdrPlaybackMode = { HdrPlaybackMode.HDR10_BRIGHT },
) : ExtractorsFactory {

    override fun createExtractors(): Array<Extractor> =
        delegate.createExtractors()
            .map { Dv7ExtractorWrapper(it, stripDv7ToHevc, forceStripAllDv, hdrMode) }
            .toTypedArray()

    override fun createExtractors(
        uri: Uri,
        responseHeaders: Map<String, List<String>>,
    ): Array<Extractor> =
        delegate.createExtractors(uri, responseHeaders)
            .map { Dv7ExtractorWrapper(it, stripDv7ToHevc, forceStripAllDv, hdrMode) }
            .toTypedArray()
}

@OptIn(UnstableApi::class)
private class Dv7ExtractorWrapper(
    private val delegate: Extractor,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
    private val hdrMode: () -> HdrPlaybackMode,
) : Extractor {

    override fun sniff(input: ExtractorInput): Boolean = delegate.sniff(input)

    override fun init(output: ExtractorOutput) {
        delegate.init(object : ExtractorOutput {
            override fun track(id: Int, type: Int): TrackOutput {
                val trackOutput = output.track(id, type)
                return if (type == C.TRACK_TYPE_VIDEO) {
                    Dv7FormatTrackOutput(trackOutput, stripDv7ToHevc, forceStripAllDv, hdrMode)
                } else {
                    trackOutput
                }
            }

            override fun endTracks() = output.endTracks()

            override fun seekMap(seekMap: SeekMap) = output.seekMap(seekMap)
        })
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int =
        delegate.read(input, seekPosition)

    override fun seek(position: Long, timeUs: Long) = delegate.seek(position, timeUs)

    override fun release() = delegate.release()
}

@OptIn(UnstableApi::class)
private class Dv7FormatTrackOutput(
    private val delegate: TrackOutput,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
    private val hdrMode: () -> HdrPlaybackMode,
) : TrackOutput {

    override fun format(format: Format) {
        val mode = hdrMode()
        val isDv = format.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION
        // Never rewrite DV Profile 5 to HEVC — Profile 5 uses proprietary IPTPQc2 with no HDR10 base layer.
        val isDvProfile5 = isDv && isDolbyVisionProfile5Codec(format.codecs)
        val shouldRewriteDv = isDv && !isDvProfile5 && (
            forceStripAllDv() ||
                mode == HdrPlaybackMode.SDR_TONEMAP ||
                (stripDv7ToHevc() && isDolbyVisionProfile7Codec(format.codecs))
            )

        if (shouldRewriteDv) {
            val existing = format.colorInfo
            val validHdrTransfer = existing?.colorTransfer == C.COLOR_TRANSFER_ST2084 ||
                existing?.colorTransfer == C.COLOR_TRANSFER_HLG
            val safeColorSpace = existing?.colorSpace?.takeIf { it != Format.NO_VALUE } ?: C.COLOR_SPACE_BT2020
            val safeColorRange = existing?.colorRange?.takeIf { it != Format.NO_VALUE } ?: C.COLOR_RANGE_LIMITED
            val safeTransfer = if (validHdrTransfer) existing!!.colorTransfer else C.COLOR_TRANSFER_ST2084
            val staticInfo = if (mode == HdrPlaybackMode.HDR10_BRIGHT) null else existing?.hdrStaticInfo

            val hdrColorInfo = ColorInfo.Builder()
                .setColorSpace(safeColorSpace)
                .setColorRange(safeColorRange)
                .setColorTransfer(safeTransfer)
                .setHdrStaticInfo(staticInfo)
                .build()

            delegate.format(
                format.buildUpon()
                    .setSampleMimeType(MimeTypes.VIDEO_H265)
                    .setCodecs("hvc1.2.4.L153.B0")
                    .setColorInfo(hdrColorInfo)
                    .build(),
            )
            return
        }

        // For native HDR10 HEVC/VP9/AV1 tracks, also strip 4000-nit static mastering clamp in HDR Bright mode.
        val existingColor = format.colorInfo
        if (mode == HdrPlaybackMode.HDR10_BRIGHT &&
            existingColor != null &&
            existingColor.colorTransfer == C.COLOR_TRANSFER_ST2084 &&
            existingColor.hdrStaticInfo != null
        ) {
            val brightenedColor = existingColor.buildUpon()
                .setHdrStaticInfo(null)
                .build()
            delegate.format(
                format.buildUpon()
                    .setColorInfo(brightenedColor)
                    .build(),
            )
            return
        }

        delegate.format(format)
    }

    override fun sampleData(
        input: DataReader,
        length: Int,
        allowEndOfInput: Boolean,
        sampleDataPart: Int,
    ): Int = delegate.sampleData(input, length, allowEndOfInput, sampleDataPart)

    override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) =
        delegate.sampleData(data, length, sampleDataPart)

    override fun sampleMetadata(
        timeUs: Long,
        flags: Int,
        size: Int,
        offset: Int,
        cryptoData: TrackOutput.CryptoData?,
    ) = delegate.sampleMetadata(timeUs, flags, size, offset, cryptoData)
}

/**
 * Custom [DefaultRenderersFactory] that:
 * 1) Applies [HdrPlaybackMode] at `MediaCodec` configuration time (Android 12+ hardware SDR
 *    tone-mapping via `KEY_COLOR_TRANSFER_REQUEST = COLOR_TRANSFER_SDR_VIDEO`, or stripping
 *    4000-nit static HDR metadata in `HDR10_BRIGHT` mode).
 * 2) Wraps ExoPlayer's [AudioSink] with [PlaybackAudioTapSink] so the built-in real-time
 *    audio-to-subtitle auto-sync engine receives decoded PCM audio without disturbing playback.
 */
@OptIn(UnstableApi::class)
class CitadelRenderersFactory(
    context: Context,
    private val hdrMode: () -> HdrPlaybackMode,
    private val audioSyncEngine: AudioSubtitleSyncEngine,
) : DefaultRenderersFactory(context) {

    override fun buildVideoRenderers(
        context: Context,
        extensionRendererMode: Int,
        mediaCodecSelector: MediaCodecSelector,
        enableDecoderFallback: Boolean,
        eventHandler: Handler,
        eventListener: VideoRendererEventListener,
        allowedVideoJoiningTimeMs: Long,
        out: ArrayList<Renderer>,
    ) {
        super.buildVideoRenderers(
            context,
            extensionRendererMode,
            mediaCodecSelector,
            enableDecoderFallback,
            eventHandler,
            eventListener,
            allowedVideoJoiningTimeMs,
            out,
        )
        val hdrVideoRenderer = HdrAwareMediaCodecVideoRenderer(
            context = context,
            codecAdapterFactory = getCodecAdapterFactory(),
            mediaCodecSelector = mediaCodecSelector,
            allowedJoiningTimeMs = allowedVideoJoiningTimeMs,
            enableDecoderFallback = enableDecoderFallback,
            eventHandler = eventHandler,
            eventListener = eventListener,
            maxDroppedFramesToNotify = MAX_DROPPED_VIDEO_FRAME_COUNT_TO_NOTIFY,
            hdrMode = hdrMode,
        )
        val stockIdx = out.indexOfFirst { it is MediaCodecVideoRenderer }
        if (stockIdx >= 0) {
            out[stockIdx] = hdrVideoRenderer
        } else {
            out.add(0, hdrVideoRenderer)
        }
    }

    override fun buildAudioSink(
        context: Context,
        enableFloatOutput: Boolean,
        enableAudioTrackPlaybackParams: Boolean,
    ): AudioSink? {
        val delegate = super.buildAudioSink(
            context,
            enableFloatOutput,
            enableAudioTrackPlaybackParams,
        ) ?: return null
        return PlaybackAudioTapSink(delegate, audioSyncEngine)
    }
}

@OptIn(UnstableApi::class)
private class HdrAwareMediaCodecVideoRenderer(
    context: Context,
    codecAdapterFactory: MediaCodecAdapter.Factory,
    mediaCodecSelector: MediaCodecSelector,
    allowedJoiningTimeMs: Long,
    enableDecoderFallback: Boolean,
    eventHandler: Handler?,
    eventListener: VideoRendererEventListener?,
    maxDroppedFramesToNotify: Int,
    private val hdrMode: () -> HdrPlaybackMode,
) : MediaCodecVideoRenderer(
    context,
    codecAdapterFactory,
    mediaCodecSelector,
    allowedJoiningTimeMs,
    enableDecoderFallback,
    eventHandler,
    eventListener,
    maxDroppedFramesToNotify,
) {

    override fun getMediaCodecConfiguration(
        codecInfo: Media3CodecInfo,
        format: Format,
        crypto: MediaCrypto?,
        codecOperatingRate: Float,
    ): MediaCodecAdapter.Configuration {
        val config = super.getMediaCodecConfiguration(codecInfo, format, crypto, codecOperatingRate)
        val mode = hdrMode()
        val isHdr = format.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION ||
            format.colorInfo?.colorTransfer == C.COLOR_TRANSFER_ST2084 ||
            format.colorInfo?.colorTransfer == C.COLOR_TRANSFER_HLG

        if (isHdr && mode == HdrPlaybackMode.SDR_TONEMAP && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            runCatching {
                config.mediaFormat.setInteger(
                    MediaFormat.KEY_COLOR_TRANSFER_REQUEST,
                    MediaFormat.COLOR_TRANSFER_SDR_VIDEO,
                )
            }
        } else if (isHdr && mode == HdrPlaybackMode.HDR10_BRIGHT) {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    config.mediaFormat.removeKey(MediaFormat.KEY_HDR_STATIC_INFO)
                }
            }
        }
        return config
    }
}
