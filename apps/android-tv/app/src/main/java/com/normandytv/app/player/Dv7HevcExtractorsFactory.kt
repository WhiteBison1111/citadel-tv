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
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.util.Locale

private const val NAL_TYPE_DV_RPU = 62
private const val NAL_TYPE_DV_EL = 63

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
        val hasDvheDtb = codecList.codecInfos.any { info ->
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
        hasDvheDtb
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

internal class ExposedByteArrayOutputStream(initialSize: Int) : ByteArrayOutputStream(initialSize) {
    fun backingArray(): ByteArray = buf
}

private fun findStartCode(data: ByteArray, from: Int, limit: Int): Int {
    var i = from
    while (i + 2 < limit) {
        if (data[i].toInt() == 0 && data[i + 1].toInt() == 0) {
            if (data[i + 2].toInt() == 1) return i
            if (i + 3 < limit && data[i + 2].toInt() == 0 && data[i + 3].toInt() == 1) return i
        }
        i++
    }
    return -1
}

private fun startCodeLength(data: ByteArray, offset: Int, limit: Int): Int {
    return if (offset + 3 < limit &&
        data[offset].toInt() == 0 &&
        data[offset + 1].toInt() == 0 &&
        data[offset + 2].toInt() == 0 &&
        data[offset + 3].toInt() == 1
    ) {
        4
    } else {
        3
    }
}

/**
 * Strips Dolby Vision RPU (NAL type 62), enhancement layer (NAL type 63), and non-zero HEVC
 * layer_id NAL units from an Annex-B HEVC sample, leaving the HDR10 base layer intact.
 */
internal fun stripDvRpuAndElAnnexB(
    sample: ByteArray,
    sampleLen: Int,
    out: ExposedByteArrayOutputStream,
): Boolean {
    out.reset()
    var scan = 0
    var changed = false
    while (scan < sampleLen) {
        val startCode = findStartCode(sample, scan, sampleLen)
        if (startCode < 0) {
            out.write(sample, scan, sampleLen - scan)
            break
        }
        val scLen = startCodeLength(sample, startCode, sampleLen)
        val nalBegin = startCode + scLen
        val nextStartCode = findStartCode(sample, nalBegin + 2, sampleLen)
        val nalEnd = if (nextStartCode < 0) sampleLen else nextStartCode

        if (startCode > scan) {
            out.write(sample, scan, startCode - scan)
        }

        if (nalBegin < nalEnd) {
            val nalType = (sample[nalBegin].toInt() ushr 1) and 0x3F
            val layerId = if (nalBegin + 1 < nalEnd) {
                ((sample[nalBegin].toInt() and 0x01) shl 5) or
                    ((sample[nalBegin + 1].toInt() ushr 3) and 0x1F)
            } else {
                0
            }
            if (nalType == NAL_TYPE_DV_RPU || nalType == NAL_TYPE_DV_EL || layerId > 0) {
                changed = true
            } else {
                out.write(sample, startCode, nalEnd - startCode)
            }
        }
        scan = nalEnd
    }
    return changed
}

/**
 * Rewrites Dolby Vision Profile 7 video tracks (`dvhe.07` / `dvh1.07`) to standard HDR10 HEVC
 * (`video/hevc`, `codecs = null`) at the extractor boundary and strips DV RPU/EL NALs so stock
 * Media3 hardware decoders play 4K DV7 REMUXes reliably without black-screen/hang states.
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

    private val videoTrackOutputs = mutableListOf<Dv7TrackOutputWrapper>()

    override fun sniff(input: ExtractorInput): Boolean = delegate.sniff(input)

    override fun init(output: ExtractorOutput) {
        delegate.init(object : ExtractorOutput {
            override fun track(id: Int, type: Int): TrackOutput {
                val trackOutput = delegateTrack(output, id, type)
                if (type == C.TRACK_TYPE_VIDEO) {
                    val wrapped = Dv7TrackOutputWrapper(trackOutput, stripDv7ToHevc, forceStripAllDv)
                    videoTrackOutputs.add(wrapped)
                    return wrapped
                }
                return trackOutput
            }

            override fun endTracks() = output.endTracks()

            override fun seekMap(seekMap: SeekMap) = output.seekMap(seekMap)
        })
    }

    private fun delegateTrack(output: ExtractorOutput, id: Int, type: Int): TrackOutput =
        output.track(id, type)

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int =
        delegate.read(input, seekPosition)

    override fun seek(position: Long, timeUs: Long) {
        videoTrackOutputs.forEach { it.resetPendingSamples() }
        delegate.seek(position, timeUs)
    }

    override fun release() {
        videoTrackOutputs.forEach { it.resetPendingSamples() }
        videoTrackOutputs.clear()
        delegate.release()
    }
}

@OptIn(UnstableApi::class)
private class Dv7TrackOutputWrapper(
    private val delegate: TrackOutput,
    private val stripDv7ToHevc: () -> Boolean,
    private val forceStripAllDv: () -> Boolean,
) : TrackOutput {

    private var rewritingToHevc = false
    private val frameBuf = ExposedByteArrayOutputStream(64 * 1024)
    private val stripOut = ExposedByteArrayOutputStream(64 * 1024)
    private val readTmp = ByteArray(16 * 1024)

    fun resetPendingSamples() {
        frameBuf.reset()
        stripOut.reset()
    }

    override fun format(format: Format) {
        val isDv = format.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION
        val shouldRewrite = isDv && (
            forceStripAllDv() || (stripDv7ToHevc() && isDolbyVisionProfile7Codec(format.codecs))
        )
        rewritingToHevc = shouldRewrite
        frameBuf.reset()
        stripOut.reset()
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
    ): Int {
        if (!rewritingToHevc) {
            return delegate.sampleData(input, length, allowEndOfInput, sampleDataPart)
        }
        val toRead = minOf(length, readTmp.size)
        val bytesRead = input.read(readTmp, 0, toRead)
        if (bytesRead == C.RESULT_END_OF_INPUT) {
            if (allowEndOfInput) return C.RESULT_END_OF_INPUT
            throw EOFException()
        }
        if (bytesRead > 0) {
            frameBuf.write(readTmp, 0, bytesRead)
        }
        return bytesRead
    }

    override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) {
        if (!rewritingToHevc) {
            delegate.sampleData(data, length, sampleDataPart)
            return
        }
        if (length > 0) {
            frameBuf.write(data.data, data.position, length)
            data.skipBytes(length)
        }
    }

    override fun sampleMetadata(
        timeUs: Long,
        flags: Int,
        size: Int,
        offset: Int,
        cryptoData: TrackOutput.CryptoData?,
    ) {
        if (!rewritingToHevc) {
            delegate.sampleMetadata(timeUs, flags, size, offset, cryptoData)
            return
        }
        val buffered = frameBuf.size()
        if (cryptoData == null && offset == 0 && buffered == size && size > 4) {
            val changed = runCatching {
                stripDvRpuAndElAnnexB(frameBuf.backingArray(), size, stripOut)
            }.getOrDefault(false)
            val useStripped = changed && stripOut.size() > 0
            val outBytes = if (useStripped) stripOut.backingArray() else frameBuf.backingArray()
            val outLen = if (useStripped) stripOut.size() else size
            delegate.sampleData(ParsableByteArray(outBytes, outLen), outLen, TrackOutput.SAMPLE_DATA_PART_MAIN)
            delegate.sampleMetadata(timeUs, flags, outLen, 0, null)
        } else if (buffered > 0) {
            delegate.sampleData(
                ParsableByteArray(frameBuf.backingArray(), buffered),
                buffered,
                TrackOutput.SAMPLE_DATA_PART_MAIN,
            )
            delegate.sampleMetadata(timeUs, flags, size, offset, cryptoData)
        } else {
            delegate.sampleMetadata(timeUs, flags, size, offset, cryptoData)
        }
        frameBuf.reset()
    }
}
