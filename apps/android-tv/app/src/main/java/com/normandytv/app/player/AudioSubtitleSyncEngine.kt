package com.normandytv.app.player

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import kotlin.math.sqrt
import kotlin.math.tanh

data class AudioSyncResult(
    val offsetMs: Long,
    val confidence: Double,
    val prominence: Double,
    val locked: Boolean,
    val analyzedSec: Double,
)

/**
 * Lightweight, zero-addon built-in Audio-to-Subtitle Auto-Sync engine.
 *
 * Works on EVERY stream (including streams with zero embedded subtitles such as TS/HD-Rips,
 * MP4s, and HLS feeds) by tapping ExoPlayer's own decoded PCM audio:
 * 1) Favors the center channel on 5.1/7.1 surround tracks where film dialogue lives.
 * 2) Runs a lightweight 300 Hz – 3400 Hz speech-band filter in 50 ms frames (20 Hz timeline).
 * 3) Cross-correlates the observed speech-activity + speech-onset curve against the loaded
 *    external subtitle dialogue timeline across +/- 30 seconds in 50 ms steps.
 * 4) Requires two consecutive agreeing correlation peaks (or one ultra-high-confidence peak)
 *    before locking, preventing false jumps during music intros or action scenes.
 */
class AudioSubtitleSyncEngine {

    private companion object {
        const val FRAME_MS = 50L
        const val MAX_FRAMES = 1_800 // 90 seconds of 50 ms frames
        const val MIN_ANALYZE_FRAMES = 320 // 16 seconds of audio
        const val MAX_LAG_MS = 30_000L
        const val EXCLUSION_LAG_FRAMES = 30 // +/- 1.5s around primary peak
    }

    private val lock = Any()
    private val ringTimesMs = LongArray(MAX_FRAMES)
    private val ringVoiceEnergy = FloatArray(MAX_FRAMES)
    private var ringWriteIdx = 0
    private var ringCount = 0

    // Accumulator for partial 50ms voice frames inside the audio playback thread
    private var curFrameStartMs = -1L
    private var curFrameSamples = 0
    private var curFrameSqSum = 0.0
    private var curSampleRate = 48_000

    // 1st-order vocal bandpass filter state (~280 Hz HPF + ~3400 Hz LPF)
    private var hpPrevX = 0f
    private var hpPrevY = 0f
    private var lpPrevY = 0f

    // Consecutive agreement state to guard against false locks
    private var lastCandidateOffsetMs: Long? = null
    private var agreeingCount = 0

    @Volatile
    var isEnabled: Boolean = false

    fun reset(clearEnabled: Boolean = false) {
        synchronized(lock) {
            ringWriteIdx = 0
            ringCount = 0
            curFrameStartMs = -1L
            curFrameSamples = 0
            curFrameSqSum = 0.0
            hpPrevX = 0f
            hpPrevY = 0f
            lpPrevY = 0f
            lastCandidateOffsetMs = null
            agreeingCount = 0
            if (clearEnabled) isEnabled = false
        }
    }

    fun onDiscontinuity() {
        synchronized(lock) {
            // Keep existing buffer only if contiguous; on seek, flush accumulator so stale timing never mixes.
            curFrameStartMs = -1L
            curFrameSamples = 0
            curFrameSqSum = 0.0
            hpPrevX = 0f
            hpPrevY = 0f
            lpPrevY = 0f
        }
    }

    /** Called on ExoPlayer's audio thread; O(N), zero allocations, never blocks playback. */
    fun feedMonoPcm(mono: FloatArray, frames: Int, sampleRate: Int, mediaTimeUs: Long) {
        if (!isEnabled || frames <= 0 || sampleRate <= 0 || mediaTimeUs < 0L) return
        val sr = sampleRate.coerceIn(8_000, 192_000)
        val samplesPerBin = ((sr * FRAME_MS) / 1000L).toInt().coerceAtLeast(1)
        val startMs = mediaTimeUs / 1000L

        // Precompute lightweight 1st-order RC filter coefficients for vocal band (280 Hz – 3400 Hz)
        val dt = 1.0f / sr.toFloat()
        val rcHp = 1.0f / (2.0f * PI.toFloat() * 280.0f)
        val alphaHp = rcHp / (rcHp + dt)
        val rcLp = 1.0f / (2.0f * PI.toFloat() * 3400.0f)
        val alphaLp = dt / (rcLp + dt)

        synchronized(lock) {
            if (sr != curSampleRate) {
                curSampleRate = sr
                hpPrevX = 0f
                hpPrevY = 0f
                lpPrevY = 0f
            }
            // Detect seeks (> 2s jump) and start a clean timeline window
            if (ringCount > 0) {
                val prevIdx = (ringWriteIdx - 1 + MAX_FRAMES) % MAX_FRAMES
                val prevMs = ringTimesMs[prevIdx]
                if (abs(startMs - prevMs) > 2_500L) {
                    ringWriteIdx = 0
                    ringCount = 0
                    curFrameStartMs = -1L
                    curFrameSamples = 0
                    curFrameSqSum = 0.0
                    lastCandidateOffsetMs = null
                    agreeingCount = 0
                }
            }
            if (curFrameStartMs < 0L) {
                curFrameStartMs = startMs
            }

            var hpX = hpPrevX
            var hpY = hpPrevY
            var lpY = lpPrevY
            for (i in 0 until frames) {
                val x = mono[i]
                // High-pass @ ~280 Hz (cuts bass rumble / explosions / sub-bass score)
                val yHp = alphaHp * (hpY + x - hpX)
                hpX = x
                hpY = yHp
                // Low-pass @ ~3400 Hz (cuts hi-hats / hiss / wind)
                lpY += alphaLp * (yHp - lpY)

                curFrameSqSum += (lpY * lpY).toDouble()
                curFrameSamples++

                if (curFrameSamples >= samplesPerBin) {
                    val rms = sqrt(curFrameSqSum / curFrameSamples.toDouble()).toFloat()
                    ringTimesMs[ringWriteIdx] = curFrameStartMs
                    ringVoiceEnergy[ringWriteIdx] = rms
                    ringWriteIdx = (ringWriteIdx + 1) % MAX_FRAMES
                    if (ringCount < MAX_FRAMES) ringCount++

                    curFrameStartMs += FRAME_MS
                    curFrameSamples = 0
                    curFrameSqSum = 0.0
                }
            }
            hpPrevX = hpX
            hpPrevY = hpY
            lpPrevY = lpY
        }
    }

    /**
     * Runs cross-correlation against [cues] on a background coroutine (`Dispatchers.Default`).
     * Returns an [AudioSyncResult] once enough dialogue has been observed; `locked == true`
     * signals that the offset passed strict confidence and consistency checks.
     */
    fun analyzeOffset(cues: List<SidecarCue>, speedScale: Double = 1.0): AudioSyncResult? {
        if (cues.size < 10) return null
        val safeScale = if (speedScale.isFinite() && speedScale in 0.8..1.25) speedScale else 1.0

        val times: LongArray
        val energies: FloatArray
        val n: Int
        synchronized(lock) {
            if (ringCount < MIN_ANALYZE_FRAMES) return null
            n = ringCount
            times = LongArray(n)
            energies = FloatArray(n)
            val start = (ringWriteIdx - n + MAX_FRAMES) % MAX_FRAMES
            for (i in 0 until n) {
                val idx = (start + i) % MAX_FRAMES
                times[i] = ringTimesMs[idx]
                energies[i] = ringVoiceEnergy[idx]
            }
        }

        val tStartMs = times[0]
        val tEndMs = times[n - 1]
        val spanSec = (tEndMs - tStartMs) / 1000.0
        if (spanSec < 15.0) return null

        // 1) Adaptive speech activity probability curve [0..1] from vocal-band RMS
        val sortedE = energies.sortedArray()
        val floorE = sortedE[(n * 20) / 100]
        val ceilE = sortedE[(n * 88) / 100]
        val dynamicRange = ceilE - floorE
        if (dynamicRange < 0.004f || ceilE < 0.008f) return null

        val speechProb = FloatArray(n)
        var speechFrames = 0
        for (i in 0 until n) {
            val norm = ((energies[i] - floorE) / dynamicRange).coerceIn(0f, 1f)
            // Smooth soft-threshold around mid-energy to suppress low-level background music
            val p = ((norm - 0.22f) / 0.55f).coerceIn(0f, 1f)
            speechProb[i] = p
            if (p >= 0.45f) speechFrames++
        }
        val speechSec = speechFrames * (FRAME_MS / 1000.0)
        if (speechSec < 2.5 || speechSec > spanSec * 0.92) return null

        // 2) Speech-onset rise curve (highlights phrase starts — sharp timing signature!)
        val audioOnset = FloatArray(n)
        for (i in 3 until n - 3) {
            val before = (speechProb[i - 3] + speechProb[i - 2] + speechProb[i - 1]) / 3f
            val after = (speechProb[i] + speechProb[i + 1] + speechProb[i + 2]) / 3f
            audioOnset[i] = max(0f, after - before)
        }
        val smoothAudioOnset = boxSmooth3(audioOnset)

        // 3) Build matching 20 Hz subtitle timeline covering [tStart - MAX_LAG, tEnd + MAX_LAG]
        val maxLagFrames = (MAX_LAG_MS / FRAME_MS).toInt()
        val subStartMs = tStartMs - MAX_LAG_MS
        val subLen = n + 2 * maxLagFrames + 4
        val subActive = FloatArray(subLen)
        val subOnset = FloatArray(subLen)

        var spokenCueCount = 0
        val windowMinSubMs = ((subStartMs) * safeScale).roundToLong() - 5_000L
        val windowMaxSubMs = ((tEndMs + MAX_LAG_MS) * safeScale).roundToLong() + 5_000L
        for (cue in cues) {
            if (cue.endMs < windowMinSubMs) continue
            if (cue.startMs > windowMaxSubMs) break
            if (isNonSpeechSdhCue(cue.text)) continue

            val sMs = (cue.startMs / safeScale).roundToLong()
            val eMs = (cue.endMs / safeScale).roundToLong()
            val sIdx = ((sMs - subStartMs) / FRAME_MS).toInt().coerceIn(0, subLen - 1)
            val eIdx = ((eMs - subStartMs) / FRAME_MS).toInt().coerceIn(0, subLen - 1)
            if (eIdx <= sIdx) continue
            spokenCueCount++
            for (k in sIdx..eIdx) {
                subActive[k] = 1f
            }
            // Mark dialogue onset impulse around cue start
            for (d in -2..2) {
                val idx = sIdx + d
                if (idx in 0 until subLen) {
                    val w = 1.0f - (abs(d) * 0.3f)
                    if (w > subOnset[idx]) subOnset[idx] = w
                }
            }
        }
        if (spokenCueCount < 4) return null

        // Precompute zero-mean normalized audio vectors
        val audioActMean = speechProb.average().toFloat()
        val audioOnsetMean = smoothAudioOnset.average().toFloat()
        var audioActNormSq = 0.0
        var audioOnsetNormSq = 0.0
        val aAct = FloatArray(n) { i ->
            val v = speechProb[i] - audioActMean
            audioActNormSq += (v * v).toDouble()
            v
        }
        val aOns = FloatArray(n) { i ->
            val v = smoothAudioOnset[i] - audioOnsetMean
            audioOnsetNormSq += (v * v).toDouble()
            v
        }
        val aActNorm = sqrt(audioActNormSq).coerceAtLeast(1e-6)
        val aOnsNorm = sqrt(audioOnsetNormSq).coerceAtLeast(1e-6)

        // 4) Search lags in [-MAX_LAG_MS, +MAX_LAG_MS] (step = 50ms)
        // Sign convention: offsetMs = lagFrames * FRAME_MS.
        // At video time t, subtitle cue is looked up at (t - offsetMs).
        // Index in subActive corresponding to (tStart + i*FRAME_MS - lag*FRAME_MS) is:
        // ((tStart + i*50 - lag*50) - (tStart - maxLag*50)) / 50 = (maxLag - lag) + i.
        val lagCount = 2 * maxLagFrames + 1
        val scores = DoubleArray(lagCount)
        var bestIdx = -1
        var bestScore = Double.NEGATIVE_INFINITY

        for (k in 0 until lagCount) {
            val lagFrames = k - maxLagFrames // [-maxLagFrames .. +maxLagFrames]
            val subBase = maxLagFrames - lagFrames
            if (subBase < 0 || subBase + n > subLen) continue

            var sumSAct = 0.0
            var sumSOns = 0.0
            for (i in 0 until n) {
                sumSAct += subActive[subBase + i]
                sumSOns += subOnset[subBase + i]
            }
            if (sumSAct < 20.0) {
                scores[k] = -1.0
                continue
            }
            val meanSAct = (sumSAct / n).toFloat()
            val meanSOns = (sumSOns / n).toFloat()

            var dotAct = 0.0
            var normSActSq = 0.0
            var dotOns = 0.0
            var normSOnsSq = 0.0
            for (i in 0 until n) {
                val sa = subActive[subBase + i] - meanSAct
                dotAct += aAct[i] * sa
                normSActSq += sa * sa

                val so = subOnset[subBase + i] - meanSOns
                dotOns += aOns[i] * so
                normSOnsSq += so * so
            }
            val nccAct = if (normSActSq > 1e-6) dotAct / (aActNorm * sqrt(normSActSq)) else 0.0
            val nccOns = if (normSOnsSq > 1e-6) dotOns / (aOnsNorm * sqrt(normSOnsSq)) else 0.0
            val combined = 0.60 * nccAct + 0.40 * nccOns
            scores[k] = combined
            if (combined > bestScore) {
                bestScore = combined
                bestIdx = k
            }
        }

        if (bestIdx < 0 || !bestScore.isFinite()) return null

        // Find strongest runner-up outside +/- 1.5s exclusion window
        var runnerUp = Double.NEGATIVE_INFINITY
        for (k in 0 until lagCount) {
            if (abs(k - bestIdx) > EXCLUSION_LAG_FRAMES && scores[k] > runnerUp) {
                runnerUp = scores[k]
            }
        }
        val prominence = if (runnerUp.isFinite()) bestScore - runnerUp else bestScore

        // Parabolic sub-frame refinement
        var refinedIdx = bestIdx.toDouble()
        if (bestIdx in 1 until lagCount - 1) {
            val left = scores[bestIdx - 1]
            val right = scores[bestIdx + 1]
            val denom = left - 2.0 * bestScore + right
            if (denom < -1e-6) {
                refinedIdx += (0.5 * (left - right) / denom).coerceIn(-0.5, 0.5)
            }
        }
        val rawOffsetMs = ((refinedIdx - maxLagFrames) * FRAME_MS.toDouble())
        val roundedOffsetMs = ((rawOffsetMs / 50.0).roundToLong()) * 50L

        val passesThreshold = bestScore >= 0.22 && prominence >= 0.055
        val ultraConfident = bestScore >= 0.36 && prominence >= 0.10 && spanSec >= 24.0

        var locked = false
        synchronized(lock) {
            if (ultraConfident) {
                locked = true
                lastCandidateOffsetMs = roundedOffsetMs
                agreeingCount = 2
            } else if (passesThreshold) {
                val prev = lastCandidateOffsetMs
                if (prev != null && abs(prev - roundedOffsetMs) <= 300L) {
                    agreeingCount++
                    if (agreeingCount >= 2) {
                        locked = true
                    }
                } else {
                    lastCandidateOffsetMs = roundedOffsetMs
                    agreeingCount = 1
                }
            } else {
                agreeingCount = 0
            }
        }

        return AudioSyncResult(
            offsetMs = roundedOffsetMs,
            confidence = bestScore,
            prominence = prominence,
            locked = locked,
            analyzedSec = spanSec,
        )
    }

    private fun boxSmooth3(input: FloatArray): FloatArray {
        val n = input.size
        if (n < 3) return input
        val out = FloatArray(n)
        for (i in 0 until n) {
            val l = if (i > 0) input[i - 1] else input[i]
            val c = input[i]
            val r = if (i + 1 < n) input[i + 1] else input[i]
            out[i] = 0.25f * l + 0.5f * c + 0.25f * r
        }
        return out
    }

    private fun isNonSpeechSdhCue(text: String): Boolean {
        val t = text.trim()
        if (t.length < 2) return true
        val first = t.first()
        val last = t.last()
        return (first == '[' && last == ']') ||
            (first == '(' && last == ')') ||
            first == '♪' || first == '♫' ||
            last == '♪' || last == '♫' ||
            t.startsWith("🎵") || t.startsWith("🎶")
    }
}

/**
 * Non-intrusive [ForwardingAudioSink] that taps ExoPlayer's decoded PCM buffers (favoring the
 * center dialogue channel on surround tracks) and feeds [AudioSubtitleSyncEngine] without
 * modifying or delaying audio playback.
 */
@OptIn(UnstableApi::class)
class PlaybackAudioTapSink(
    sink: AudioSink,
    private val engine: AudioSubtitleSyncEngine,
) : ForwardingAudioSink(sink) {

    private var pcmFormat: Format? = null
    private var outputStreamOffsetUs = 0L
    private var pendingBuffer: ByteBuffer? = null
    private var monoScratch = FloatArray(0)

    override fun configure(
        inputFormat: Format,
        specifiedBufferSize: Int,
        outputChannels: IntArray?,
    ) {
        pcmFormat = inputFormat.takeIf {
            it.sampleMimeType == MimeTypes.AUDIO_RAW &&
                (it.pcmEncoding == C.ENCODING_PCM_16BIT || it.pcmEncoding == C.ENCODING_PCM_FLOAT) &&
                it.channelCount > 0 &&
                it.sampleRate > 0
        }
        pendingBuffer = null
        engine.onDiscontinuity()
        super.configure(inputFormat, specifiedBufferSize, outputChannels)
    }

    override fun setOutputStreamOffsetUs(outputStreamOffsetUs: Long) {
        this.outputStreamOffsetUs = outputStreamOffsetUs
        engine.onDiscontinuity()
        super.setOutputStreamOffsetUs(outputStreamOffsetUs)
    }

    override fun handleBuffer(
        buffer: ByteBuffer,
        presentationTimeUs: Long,
        encodedAccessUnitCount: Int,
    ): Boolean {
        val fmt = pcmFormat
        if (fmt != null && engine.isEnabled && buffer !== pendingBuffer) {
            pendingBuffer = buffer
            runCatching {
                tapPcm(buffer, fmt, presentationTimeUs - outputStreamOffsetUs)
            }
        }
        val consumed = super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
        if (consumed) pendingBuffer = null
        return consumed
    }

    override fun flush() {
        pendingBuffer = null
        engine.onDiscontinuity()
        super.flush()
    }

    override fun handleDiscontinuity() {
        pendingBuffer = null
        engine.onDiscontinuity()
        super.handleDiscontinuity()
    }

    private fun tapPcm(buffer: ByteBuffer, fmt: Format, mediaTimeUs: Long) {
        if (mediaTimeUs < 0L) return
        val channels = fmt.channelCount
        val isFloat = fmt.pcmEncoding == C.ENCODING_PCM_FLOAT
        val bytesPerSample = if (isFloat) 4 else 2
        val data = buffer.duplicate().order(ByteOrder.nativeOrder())
        val frames = data.remaining() / (bytesPerSample * channels)
        if (frames <= 0) return

        if (monoScratch.size < frames) {
            monoScratch = FloatArray(max(frames, 2048))
        }
        val out = monoScratch
        val startPos = data.position()

        if (isFloat) {
            val fb = data.asFloatBuffer()
            if (channels == 1) {
                for (i in 0 until frames) out[i] = fb.get(i)
            } else if (channels == 2) {
                for (i in 0 until frames) {
                    val base = i * 2
                    out[i] = 0.5f * (fb.get(base) + fb.get(base + 1))
                }
            } else {
                // 5.1 / 7.1 surround: channel 2 is Center (dialogue channel)
                for (i in 0 until frames) {
                    val base = i * channels
                    val l = fb.get(base)
                    val r = fb.get(base + 1)
                    val c = fb.get(base + 2)
                    out[i] = 0.70f * c + 0.15f * l + 0.15f * r
                }
            }
        } else {
            val sb = data.asShortBuffer()
            val inv = 1.0f / 32768.0f
            if (channels == 1) {
                for (i in 0 until frames) out[i] = sb.get(i) * inv
            } else if (channels == 2) {
                for (i in 0 until frames) {
                    val base = i * 2
                    out[i] = (sb.get(base) + sb.get(base + 1)) * (0.5f * inv)
                }
            } else {
                for (i in 0 until frames) {
                    val base = i * channels
                    val l = sb.get(base) * inv
                    val r = sb.get(base + 1) * inv
                    val c = sb.get(base + 2) * inv
                    out[i] = 0.70f * c + 0.15f * l + 0.15f * r
                }
            }
        }

        data.position(startPos)
        engine.feedMonoPcm(out, frames, fmt.sampleRate, mediaTimeUs)
    }
}

/**
 * Zero-latency in-pipeline PCM gain processor with soft-knee hyperbolic tangent limiting.
 *
 * Replaces Android's OS-level `LoudnessEnhancer` AudioEffect, which forces AudioFlinger into a
 * buffered software DSP chain and introduces 100–250 ms of uncompensated audio/video lip-sync
 * lag on many Android TV SoCs (MediaTek, Amlogic, Google TV, Fire TV).
 *
 * Because this processor operates sample-for-sample inside ExoPlayer's own `DefaultAudioSink`
 * with zero lookahead frames, it adds 0.0 ms latency and works identically across all codecs
 * decoded by FFmpeg/MediaCodec.
 */
@OptIn(UnstableApi::class)
class ZeroLatencyGainAudioProcessor(
    initialBoostDb: Int = 0,
) : BaseAudioProcessor() {

    @Volatile
    var boostDb: Int = initialBoostDb.coerceIn(0, 24)
        set(value) {
            field = value.coerceIn(0, 24)
            linearGain = if (field <= 0) 1.0f else 10.0.pow(field / 20.0).toFloat().coerceAtMost(4.0f)
        }

    @Volatile
    private var linearGain: Float =
        if (initialBoostDb <= 0) 1.0f else 10.0.pow(initialBoostDb.coerceIn(0, 24) / 20.0).toFloat().coerceAtMost(4.0f)

    override fun onConfigure(
        inputAudioFormat: AudioProcessor.AudioFormat,
    ): AudioProcessor.AudioFormat {
        return when (inputAudioFormat.encoding) {
            C.ENCODING_PCM_16BIT, C.ENCODING_PCM_FLOAT -> inputAudioFormat
            else -> AudioProcessor.AudioFormat.NOT_SET
        }
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return

        val out = replaceOutputBuffer(remaining)
        val gain = linearGain
        if (gain <= 1.001f) {
            out.put(inputBuffer)
            out.flip()
            return
        }

        val limit = inputBuffer.limit()
        var pos = inputBuffer.position()
        when (inputAudioFormat.encoding) {
            C.ENCODING_PCM_16BIT -> {
                while (pos + 1 < limit) {
                    val sample = inputBuffer.getShort(pos).toFloat() / 32768.0f
                    val boosted = softLimit(sample * gain)
                    val quantized = (boosted * 32767.0f).roundToInt().coerceIn(-32768, 32767).toShort()
                    out.putShort(quantized)
                    pos += 2
                }
                inputBuffer.position(limit)
            }
            C.ENCODING_PCM_FLOAT -> {
                while (pos + 3 < limit) {
                    val sample = inputBuffer.getFloat(pos)
                    out.putFloat(softLimit(sample * gain))
                    pos += 4
                }
                inputBuffer.position(limit)
            }
            else -> {
                out.put(inputBuffer)
            }
        }
        out.flip()
    }

    private fun softLimit(x: Float): Float {
        // Linear up to 0.72 full scale for clean speech clarity, smooth tanh saturation above
        // 0.72 so boosted dialogue never hard-clips even at +12 dB to +20 dB.
        val ax = abs(x)
        if (ax <= 0.72f) return x
        val excess = (ax - 0.72f) / 0.28f
        val compressed = 0.72f + 0.275f * tanh(excess.toDouble()).toFloat()
        return if (x >= 0f) compressed else -compressed
    }
}
