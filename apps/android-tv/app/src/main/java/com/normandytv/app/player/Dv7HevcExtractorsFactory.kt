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
import androidx.media3.exoplayer.audio.DefaultAudioSink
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
 * Inspects a 25-byte CTA-861.3 / SMPTE ST 2086 `hdrStaticInfo` payload (little-endian):
 * - Bytes 17..18: `maxDisplayMasteringLuminance` (in nits)
 * - Bytes 21..22: `maxContentLightLevel` / MaxCLL (in nits)
 *
 * Returns true when the stream carries aggressive >1200-nit mastering (e.g. 4000-nit UHD Blu-ray
 * REMUXes) that causes mid-range and Hisense/TCL TVs to dim midtones heavily in static HDR10 mode.
 * Standard <=1000-nit streaming HDR10 (WEB-DL) returns false and preserves original metadata.
 */
internal fun hasAggressiveHighNitMastering(hdrStaticInfo: ByteArray?): Boolean {
    if (hdrStaticInfo == null || hdrStaticInfo.size < 23) return false
    val maxMasteringNits =
        ((hdrStaticInfo[18].toInt() and 0xFF) shl 8) or (hdrStaticInfo[17].toInt() and 0xFF)
    val maxCllNits =
        ((hdrStaticInfo[22].toInt() and 0xFF) shl 8) or (hdrStaticInfo[21].toInt() and 0xFF)
    return maxMasteringNits > 1200 || maxCllNits > 1500
}

/**
 * Automatic DV7 & high-nit HDR10 format handler:
 * - Rewrites Dolby Vision Profile 7 (`dvhe.07` / `dvh1.07`) to standard HDR10 HEVC
 *   (`video/hevc`, `hvc1.2.4.L153.B0`, explicit BT.2020 + ST.2084 `ColorInfo`) with static
 *   luminance clamp stripped so 4K Blu-ray REMUXes play bright and smooth without crashes.
 * - Never rewrites Dolby Vision Profile 5 (`dvhe.05`, no HDR10 base layer).
 * - For native HDR10 tracks, leaves standard <=1000-nit streams untouched and only strips
 *   aggressive >1200-nit (e.g. 4000-nit) static `hdrStaticInfo` that dims mid-range TVs.
 * - Leaves SDR, HLG, and native DV Profile 8.1 completely untouched.
 */
@OptIn(UnstableApi::class)
class Dv7HevcExtractorsFactory(
    private val delegate: ExtractorsFactory,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
) : ExtractorsFactory {

    override fun createExtractors(): Array<Extractor> =
        delegate.createExtractors()
            .map { Dv7ExtractorWrapper(it, stripDv7ToHevc, forceStripAllDv) }
            .toTypedArray()

    override fun createExtractors(
        uri: Uri,
        responseHeaders: Map<String, List<String>>,
    ): Array<Extractor> =
        delegate.createExtractors(uri, responseHeaders)
            .map { Dv7ExtractorWrapper(it, stripDv7ToHevc, forceStripAllDv) }
            .toTypedArray()
}

@OptIn(UnstableApi::class)
private class Dv7ExtractorWrapper(
    private val delegate: Extractor,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
) : Extractor {

    override fun sniff(input: ExtractorInput): Boolean = delegate.sniff(input)

    override fun init(output: ExtractorOutput) {
        delegate.init(object : ExtractorOutput {
            override fun track(id: Int, type: Int): TrackOutput {
                val trackOutput = output.track(id, type)
                return if (type == C.TRACK_TYPE_VIDEO) {
                    Dv7FormatTrackOutput(trackOutput, stripDv7ToHevc, forceStripAllDv)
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
) : TrackOutput {

    override fun format(format: Format) {
        val isDv = format.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION
        // Never rewrite DV Profile 5 to HEVC — Profile 5 uses proprietary IPTPQc2 with no HDR10 base layer.
        val isDvProfile5 = isDv && isDolbyVisionProfile5Codec(format.codecs)
        val shouldRewriteDv = isDv && !isDvProfile5 && (
            forceStripAllDv() || (stripDv7ToHevc() && isDolbyVisionProfile7Codec(format.codecs))
            )

        if (shouldRewriteDv) {
            val existing = format.colorInfo
            val validHdrTransfer = existing?.colorTransfer == C.COLOR_TRANSFER_ST2084 ||
                existing?.colorTransfer == C.COLOR_TRANSFER_HLG
            val safeColorSpace = existing?.colorSpace?.takeIf { it != Format.NO_VALUE } ?: C.COLOR_SPACE_BT2020
            val safeColorRange = existing?.colorRange?.takeIf { it != Format.NO_VALUE } ?: C.COLOR_RANGE_LIMITED
            val safeTransfer = if (validHdrTransfer) existing!!.colorTransfer else C.COLOR_TRANSFER_ST2084

            // Always drop static mastering clamp when downgrading DV7 REMUX -> HDR10 so TVs don't crush midtones.
            val hdrColorInfo = ColorInfo.Builder()
                .setColorSpace(safeColorSpace)
                .setColorRange(safeColorRange)
                .setColorTransfer(safeTransfer)
                .setHdrStaticInfo(null)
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

        // For native HDR10 streams, only strip static mastering info when >1200 nits (e.g. 4000-nit REMUXes).
        // Standard <=1000-nit HDR10 streaming content keeps its original ColorInfo untouched.
        val existingColor = format.colorInfo
        if (existingColor != null &&
            existingColor.colorTransfer == C.COLOR_TRANSFER_ST2084 &&
            hasAggressiveHighNitMastering(existingColor.hdrStaticInfo)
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
 * 1) Automatically strips >1200-nit static `KEY_HDR_STATIC_INFO` at `MediaCodec` configuration
 *    time when needed (leaving SDR, HLG, native DV, and standard <=1000-nit HDR10 untouched).
 * 2) Applies optional real-time A/V sync offset (`audioDelayMsProvider`) cleanly in the video
 *    renderer clock so users can fix muxed-source or Bluetooth/soundbar lip-sync drift live.
 * 3) Installs [ZeroLatencyGainAudioProcessor] directly in [DefaultAudioSink] (0 ms latency,
 *    replacing OS `LoudnessEnhancer` AudioEffect DSP lag) and wraps with [PlaybackAudioTapSink].
 */
@OptIn(UnstableApi::class)
class CitadelRenderersFactory(
    context: Context,
    private val audioSyncEngine: AudioSubtitleSyncEngine,
    private val gainProcessor: ZeroLatencyGainAudioProcessor,
    private val audioDelayMsProvider: () -> Long = { 0L },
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
            audioDelayMsProvider = audioDelayMsProvider,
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
    ): AudioSink {
        val delegate = DefaultAudioSink.Builder(context)
            .setAudioProcessors(arrayOf(gainProcessor))
            .setEnableFloatOutput(enableFloatOutput)
            .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
            .build()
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
    private val audioDelayMsProvider: () -> Long,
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

    override fun render(positionUs: Long, elapsedRealtimeUs: Long) {
        val delayMs = audioDelayMsProvider().coerceIn(-2_000L, 2_000L)
        if (delayMs == 0L) {
            super.render(positionUs, elapsedRealtimeUs)
        } else {
            // Positive delayMs delays audio relative to video (advances video frame clock);
            // negative delayMs advances audio relative to video (holds video frames briefly).
            val adjustedPosUs = (positionUs + delayMs * 1_000L).coerceAtLeast(0L)
            super.render(adjustedPosUs, elapsedRealtimeUs)
        }
    }

    override fun getMediaCodecConfiguration(
        codecInfo: Media3CodecInfo,
        format: Format,
        crypto: MediaCrypto?,
        codecOperatingRate: Float,
    ): MediaCodecAdapter.Configuration {
        val config = super.getMediaCodecConfiguration(codecInfo, format, crypto, codecOperatingRate)
        val isPqHdr10 = format.sampleMimeType != MimeTypes.VIDEO_DOLBY_VISION &&
            format.colorInfo?.colorTransfer == C.COLOR_TRANSFER_ST2084
        if (isPqHdr10 && hasAggressiveHighNitMastering(format.colorInfo?.hdrStaticInfo)) {
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    config.mediaFormat.removeKey(MediaFormat.KEY_HDR_STATIC_INFO)
                }
            }
        }
        return config
    }
}
