package com.normandytv.app.player

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.net.Uri
import android.os.Build
import android.view.Display
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.common.util.UnstableApi
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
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

/**
 * Rewrites Dolby Vision Profile 7 video tracks (`dvhe.07` / `dvh1.07`) to standard HDR10 HEVC
 * (`video/hevc`, `codecs = null`) at the extractor `format()` boundary while passing all sample
 * data directly through to Media3's `SampleQueue` (zero buffering, zero byte-count mismatch risk,
 * zero GC overhead). Stock Media3 `MatroskaExtractor` already discards MKV BlockAdditional DV7
 * enhancement layers, so rewriting the track MIME type lets the TV's hardware 4K HDR10 HEVC
 * decoder play DV Profile 7 REMUXes smoothly.
 */
@OptIn(UnstableApi::class)
class Dv7HevcExtractorsFactory(
    private val delegate: ExtractorsFactory,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
) : ExtractorsFactory {

    override fun createExtractors(): Array<Extractor> =
        delegate.createExtractors().map { Dv7ExtractorWrapper(it, stripDv7ToHevc, forceStripAllDv) }.toTypedArray()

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
        val shouldRewrite = isDv && (
            forceStripAllDv() || (stripDv7ToHevc() && isDolbyVisionProfile7Codec(format.codecs))
        )
        if (shouldRewrite) {
            delegate.format(
                format.buildUpon()
                    .setSampleMimeType(MimeTypes.VIDEO_H265)
                    .setCodecs(null)
                    .build(),
            )
        } else {
            delegate.format(format)
        }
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
