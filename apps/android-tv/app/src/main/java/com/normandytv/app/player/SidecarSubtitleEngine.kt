package com.normandytv.app.player

import androidx.media3.common.text.Cue
import com.normandytv.app.data.ResilientDns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.URLEncoder
import java.nio.charset.Charset
import java.util.Locale
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream
import java.util.zip.ZipInputStream
import kotlin.math.abs
import kotlin.math.roundToLong

data class SidecarCue(
    val startMs: Long,
    val endMs: Long,
    val text: String,
)

/**
 * Buffer-preserving external subtitle engine for Android TV.
 *
 * Downloads and parses external addon subtitles (SubSense, OpenSubtitles, AIOStreams, etc.)
 * out-of-band without ever merging them into ExoPlayer's MediaSource. This prevents
 * MergingMediaSource parser crashes (e.g. raw SRT served from extensionless URLs) and
 * lets users switch or sync external subtitles without reloading or flushing the video buffer.
 */
object SidecarSubtitleEngine {

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(ResilientDns)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .writeTimeout(10, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .retryOnConnectionFailure(true)
            .build()
    }

    private const val MAX_SUBTITLE_BYTES = 6 * 1024 * 1024

    private val TIME_RANGE_RE = Regex(
        """(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})""",
    )
    private val ASS_TAG_RE = Regex("\\{[^\\}]*\\}")
    private val ASS_DRAWING_RE = Regex("\\{[^\\}]*\\\\p[1-9]\\b", RegexOption.IGNORE_CASE)
    private val HTML_TAG_RE = Regex("""</?[a-zA-Z][^>]*>""")
    private val AD_CUE_RE = Regex(
        """(opensubtitles|osdb\.link|synced and corrected by|subtitles by|support us and become vip|advertise your product|www\.subscene|yify\s*subtitles|subtitles downloaded from|captioning sponsored by)""",
        RegexOption.IGNORE_CASE,
    )

    suspend fun fetchSidecarSubtitles(
        url: String,
        workerBaseUrl: String? = null,
    ): List<SidecarCue> = withContext(Dispatchers.IO) {
        if (!url.startsWith("http://", true) && !url.startsWith("https://", true)) {
            return@withContext emptyList()
        }
        val direct = fetchAndParseOnce(url)
        if (direct.isNotEmpty()) return@withContext direct

        // Fallback through the Citadel Worker /api/proxy/vtt endpoint if direct download
        // failed (e.g. CDN TLS/UA block, unusual encoding, or transient IP rate-limit).
        val cleanWorker = workerBaseUrl?.trim()?.trimEnd('/').orEmpty()
        if (
            cleanWorker.startsWith("https://", true) &&
            !url.contains("/api/proxy/vtt", ignoreCase = true)
        ) {
            val encoded = runCatching { URLEncoder.encode(url, "UTF-8") }.getOrNull()
            if (!encoded.isNullOrBlank()) {
                val proxied = fetchAndParseOnce("$cleanWorker/api/proxy/vtt?url=$encoded")
                if (proxied.isNotEmpty()) return@withContext proxied
            }
        }
        emptyList()
    }

    private fun fetchAndParseOnce(url: String): List<SidecarCue> = runCatching {
        // IMPORTANT: Do NOT set a manual "Accept-Encoding" header on OkHttp requests!
        // OkHttp's BridgeInterceptor automatically negotiates gzip and transparently
        // decompresses the stream ONLY when the caller leaves Accept-Encoding unset.
        val req = Request.Builder()
            .url(url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 13; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .header("Accept", "text/vtt, text/plain, application/x-subrip, */*")
            .build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return@use emptyList()
            val body = resp.body ?: return@use emptyList()
            val contentLen = body.contentLength()
            if (contentLen > MAX_SUBTITLE_BYTES) return@use emptyList()
            val rawBytes = readBounded(body.byteStream(), MAX_SUBTITLE_BYTES) ?: return@use emptyList()
            if (rawBytes.isEmpty()) return@use emptyList()

            val contentEncoding = resp.header("Content-Encoding")?.trim()?.lowercase(Locale.US)
            val payloadBytes = decompressIfNeeded(rawBytes, contentEncoding) ?: return@use emptyList()
            if (payloadBytes.isEmpty()) return@use emptyList()

            // Reject binary bitmap subtitles (e.g. Blu-ray PGS .sup magic bytes "PG" = 0x50 0x47)
            if (
                payloadBytes.size >= 4 &&
                payloadBytes[0] == 0x50.toByte() &&
                payloadBytes[1] == 0x47.toByte() &&
                payloadBytes[2] == 0x00.toByte()
            ) {
                return@use emptyList()
            }
            val decoded = decodeSubtitleBytes(payloadBytes)
            val trimmedHead = decoded.trimStart().take(64).lowercase(Locale.US)
            if (trimmedHead.startsWith("<!doctype") || trimmedHead.startsWith("<html")) {
                return@use emptyList()
            }
            parseSidecarSubtitles(decoded)
        }
    }.getOrDefault(emptyList())

    private fun readBounded(ins: InputStream, maxBytes: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        ins.use { stream ->
            var total = 0
            while (true) {
                val n = stream.read(chunk)
                if (n <= 0) break
                total += n
                if (total > maxBytes) return null
                out.write(chunk, 0, n)
            }
        }
        return out.toByteArray()
    }

    private fun decompressIfNeeded(rawBytes: ByteArray, contentEncoding: String?): ByteArray? {
        val isGzipMagic = rawBytes.size >= 2 &&
            (rawBytes[0].toInt() and 0xFF) == 0x1F &&
            (rawBytes[1].toInt() and 0xFF) == 0x8B
        if (isGzipMagic || contentEncoding == "gzip") {
            return runCatching {
                readBounded(GZIPInputStream(ByteArrayInputStream(rawBytes)), MAX_SUBTITLE_BYTES)
            }.getOrNull()
        }
        if (contentEncoding == "deflate") {
            val zlib = runCatching {
                readBounded(InflaterInputStream(ByteArrayInputStream(rawBytes)), MAX_SUBTITLE_BYTES)
            }.getOrNull()
            if (zlib != null && zlib.isNotEmpty()) return zlib
            return runCatching {
                val rawInflater = Inflater(true)
                try {
                    readBounded(InflaterInputStream(ByteArrayInputStream(rawBytes), rawInflater), MAX_SUBTITLE_BYTES)
                } finally {
                    rawInflater.end()
                }
            }.getOrNull()
        }
        val isZipMagic = rawBytes.size >= 4 &&
            (rawBytes[0].toInt() and 0xFF) == 0x50 &&
            (rawBytes[1].toInt() and 0xFF) == 0x4B &&
            (rawBytes[2].toInt() and 0xFF) == 0x03 &&
            (rawBytes[3].toInt() and 0xFF) == 0x04
        if (isZipMagic) {
            return extractSubtitleFromZip(rawBytes)
        }
        return rawBytes
    }

    private fun extractSubtitleFromZip(zipBytes: ByteArray): ByteArray? = runCatching {
        var fallbackEntry: ByteArray? = null
        ZipInputStream(ByteArrayInputStream(zipBytes)).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                if (!entry.isDirectory) {
                    val name = entry.name.lowercase(Locale.US)
                    val isSubFile = name.endsWith(".srt") ||
                        name.endsWith(".vtt") ||
                        name.endsWith(".ass") ||
                        name.endsWith(".ssa")
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(8192)
                    var total = 0
                    var exceeded = false
                    while (true) {
                        val n = zis.read(buf)
                        if (n <= 0) break
                        total += n
                        if (total > MAX_SUBTITLE_BYTES) {
                            exceeded = true
                            break
                        }
                        out.write(buf, 0, n)
                    }
                    if (!exceeded && out.size() > 0) {
                        val data = out.toByteArray()
                        if (isSubFile) return@runCatching data
                        if (fallbackEntry == null) fallbackEntry = data
                    }
                }
                zis.closeEntry()
                entry = zis.nextEntry
            }
        }
        fallbackEntry
    }.getOrNull()

    private fun decodeSubtitleBytes(bytes: ByteArray): String {
        if (bytes.size >= 2) {
            val b0 = bytes[0].toInt() and 0xFF
            val b1 = bytes[1].toInt() and 0xFF
            if (b0 == 0xFF && b1 == 0xFE) {
                return String(bytes, 2, bytes.size - 2, Charset.forName("UTF-16LE"))
            }
            if (b0 == 0xFE && b1 == 0xFF) {
                return String(bytes, 2, bytes.size - 2, Charset.forName("UTF-16BE"))
            }
        }
        val utf8 = String(bytes, Charsets.UTF_8)
        if (!utf8.contains('\uFFFD')) return utf8
        return runCatching { String(bytes, Charset.forName("windows-1252")) }.getOrDefault(utf8)
    }

    /**
     * Content-sniffing parser for SRT, WebVTT, and ASS/SSA.
     * Ignores URL extensions because providers like SubSense serve raw SRT from extensionless URLs.
     */
    fun parseSidecarSubtitles(rawText: String): List<SidecarCue> {
        if (rawText.isBlank()) return emptyList()
        val normalized = rawText
            .removePrefix("\uFEFF")
            .replace("\r\n", "\n")
            .replace("\r", "\n")

        val cues = when {
            normalized.contains("[Events]", ignoreCase = true) &&
                normalized.contains("Dialogue:", ignoreCase = true) -> parseAss(normalized)
            normalized.contains("-->") -> parseSrtOrVtt(normalized)
            else -> emptyList()
        }
        return cues.sortedBy { it.startMs }
    }

    private fun parseSrtOrVtt(text: String): List<SidecarCue> {
        val out = ArrayList<SidecarCue>(512)
        val lines = text.split('\n')
        var i = 0
        val total = lines.size
        while (i < total) {
            val line = lines[i].trim()
            if (line.isEmpty() ||
                line.startsWith("WEBVTT", ignoreCase = true) ||
                line.startsWith("NOTE") ||
                line.startsWith("STYLE") ||
                line.startsWith("REGION")
            ) {
                if (line.startsWith("NOTE") || line.startsWith("STYLE") || line.startsWith("REGION")) {
                    i++
                    while (i < total && lines[i].isNotBlank()) i++
                } else {
                    i++
                }
                continue
            }

            val match = TIME_RANGE_RE.find(line)
            if (match == null) {
                i++
                continue
            }

            val startMs = parseTimestampMs(
                hours = match.groupValues[1],
                minutes = match.groupValues[2],
                seconds = match.groupValues[3],
                millis = match.groupValues[4],
            )
            val endMs = parseTimestampMs(
                hours = match.groupValues[5],
                minutes = match.groupValues[6],
                seconds = match.groupValues[7],
                millis = match.groupValues[8],
            )

            i++
            val sb = StringBuilder()
            while (i < total) {
                val cueLine = lines[i]
                if (cueLine.isBlank()) {
                    i++
                    break
                }
                // Guard against malformed SRTs missing a blank line before the next cue timestamp
                if (TIME_RANGE_RE.containsMatchIn(cueLine)) {
                    break
                }
                if (sb.isNotEmpty()) sb.append('\n')
                sb.append(cueLine)
                i++
            }

            val cleaned = cleanSubtitleText(sb.toString())
            if (cleaned.isNotEmpty() && endMs > startMs && !isAdCue(cleaned)) {
                out.add(SidecarCue(startMs, endMs, cleaned))
            }
        }
        return out
    }

    private fun parseAss(text: String): List<SidecarCue> {
        val out = ArrayList<SidecarCue>(512)
        var inEvents = false
        var startIdx = 1
        var endIdx = 2
        var textIdx = 9
        var formatCols = 10

        for (rawLine in text.lineSequence()) {
            val line = rawLine.trim()
            if (line.startsWith("[") && line.endsWith("]")) {
                inEvents = line.equals("[Events]", ignoreCase = true)
                continue
            }
            if (!inEvents) continue
            if (line.startsWith("Format:", ignoreCase = true)) {
                val cols = line.substringAfter(':').split(',').map { it.trim().lowercase(Locale.US) }
                formatCols = cols.size.coerceAtLeast(3)
                startIdx = cols.indexOf("start").takeIf { it >= 0 } ?: 1
                endIdx = cols.indexOf("end").takeIf { it >= 0 } ?: 2
                textIdx = cols.indexOf("text").takeIf { it >= 0 } ?: (cols.size - 1)
                continue
            }
            if (!line.startsWith("Dialogue:", ignoreCase = true)) continue
            val payload = line.substringAfter(':').trimStart()
            val parts = payload.split(',', limit = formatCols)
            if (parts.size <= maxOf(startIdx, endIdx, textIdx)) continue
            val startMs = parseAssTimeMs(parts[startIdx].trim()) ?: continue
            val endMs = parseAssTimeMs(parts[endIdx].trim()) ?: continue
            val rawCueText = parts[textIdx]
            // Skip ASS vector drawing cues (e.g. {\p1}m 0 0 l 100 0...)
            if (ASS_DRAWING_RE.containsMatchIn(rawCueText)) continue
            val cleaned = cleanSubtitleText(rawCueText)
            if (cleaned.isNotEmpty() && endMs > startMs && !isAdCue(cleaned)) {
                out.add(SidecarCue(startMs, endMs, cleaned))
            }
        }
        return out
    }

    private fun parseTimestampMs(hours: String, minutes: String, seconds: String, millis: String): Long {
        val h = hours.trimEnd(':').toLongOrNull() ?: 0L
        val m = minutes.toLongOrNull() ?: 0L
        val s = seconds.toLongOrNull() ?: 0L
        val msNorm = when (millis.length) {
            1 -> millis.toLongOrNull()?.times(100L) ?: 0L
            2 -> millis.toLongOrNull()?.times(10L) ?: 0L
            else -> millis.take(3).toLongOrNull() ?: 0L
        }
        return ((h * 3600L) + (m * 60L) + s) * 1000L + msNorm
    }

    private fun parseAssTimeMs(raw: String): Long? {
        val parts = raw.split(':')
        if (parts.size != 3) return null
        val h = parts[0].toLongOrNull() ?: return null
        val m = parts[1].toLongOrNull() ?: return null
        val secParts = parts[2].split('.', ',')
        val s = secParts[0].toLongOrNull() ?: return null
        val frac = secParts.getOrNull(1).orEmpty()
        val ms = when (frac.length) {
            0 -> 0L
            1 -> (frac.toLongOrNull() ?: 0L) * 100L
            2 -> (frac.toLongOrNull() ?: 0L) * 10L
            else -> frac.take(3).toLongOrNull() ?: 0L
        }
        return ((h * 3600L) + (m * 60L) + s) * 1000L + ms
    }

    private fun cleanSubtitleText(raw: String): String {
        val noTags = raw
            .replace("\\N", "\n")
            .replace("\\n", "\n")
            .replace("\\h", " ")
            .replace(ASS_TAG_RE, "")
            .replace(HTML_TAG_RE, "")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&nbsp;", " ")
        return noTags
            .split('\n')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .joinToString("\n")
    }

    private fun isAdCue(text: String): Boolean = AD_CUE_RE.containsMatchIn(text)

    /**
     * Returns Media3 [Cue] objects active at [positionMs].
     *
     * Sign convention: positive [offsetMs] (+500ms) delays subtitles so they appear LATER;
     * negative [offsetMs] (-500ms) advances subtitles so they appear EARLIER.
     */
    fun activeCuesAt(
        cues: List<SidecarCue>,
        positionMs: Long,
        offsetMs: Long,
        speedScale: Double = 1.0,
    ): List<Cue> {
        if (cues.isEmpty()) return emptyList()
        val lookupMs = (positionMs * speedScale).roundToLong() - offsetMs
        if (lookupMs < 0L) return emptyList()

        // Binary search for the first cue with startMs > lookupMs, then walk back through overlapping cues.
        var lo = 0
        var hi = cues.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (cues[mid].startMs <= lookupMs) lo = mid + 1 else hi = mid
        }
        val active = mutableListOf<SidecarCue>()
        var idx = lo - 1
        var backSteps = 0
        while (idx >= 0 && backSteps < 16) {
            val c = cues[idx]
            if (lookupMs in c.startMs..c.endMs) {
                active.add(c)
            } else if (lookupMs - c.startMs > 30_000L) {
                break
            }
            idx--
            backSteps++
        }
        if (active.isEmpty()) return emptyList()
        active.reverse()
        return active.map { c ->
            Cue.Builder()
                .setText(c.text)
                .build()
        }
    }
}

/**
 * Automatic subtitle synchronization helper.
 *
 * 1) Detects clear PAL/NTSC 25fps-vs-23.976fps drift when subtitle timestamps overrun
 *    the video duration by ~4.27%.
 * 2) Cross-correlates incoming embedded container cues (when present) against the loaded
 *    external addon subtitle cues to automatically lock the exact millisecond timing offset.
 */
class SidecarAutoSync {

    private val observedDeltas = ArrayDeque<Long>()
    private var lastObservedText: String = ""
    private var lastObservedPosMs: Long = -1L

    fun reset() {
        observedDeltas.clear()
        lastObservedText = ""
        lastObservedPosMs = -1L
    }

    fun detectFpsScale(cues: List<SidecarCue>, durationMs: Long): Double {
        if (durationMs < 25L * 60_000L || cues.size < 80) return 1.0
        val idx98 = ((cues.size - 1) * 98) / 100
        val tailMs = cues[idx98].endMs.toDouble()
        val ratio = tailMs / durationMs.toDouble()
        // Only auto-adjust speed if subtitle timeline clearly overruns video duration by the 25/23.976 (~1.0427) factor.
        return if (ratio in 1.032..1.055) {
            25.0 / 23.976
        } else {
            1.0
        }
    }

    /**
     * Observes an embedded reference cue at [positionMs] and attempts to match it against
     * [externalCues] within +/- 60 seconds. Once 3+ observations cluster within +/- 600ms,
     * returns the consensus offset (in ms) to apply to `sidecarOffsetMs`.
     */
    fun observeEmbeddedReference(
        positionMs: Long,
        rawEmbeddedText: String,
        externalCues: List<SidecarCue>,
    ): Long? {
        if (externalCues.isEmpty() || rawEmbeddedText.isBlank()) return null
        val norm = normalizeDialogue(rawEmbeddedText)
        if (norm.length < 6) return null
        if (norm == lastObservedText && abs(positionMs - lastObservedPosMs) < 1_500L) return null
        lastObservedText = norm
        lastObservedPosMs = positionMs

        val refWords = norm.split(' ').filter { it.length >= 2 }.toSet()
        if (refWords.size < 2) return null

        val minStart = positionMs - 60_000L
        val maxStart = positionMs + 60_000L

        var bestScore = 0.0
        var bestCue: SidecarCue? = null
        for (cue in externalCues) {
            if (cue.startMs < minStart) continue
            if (cue.startMs > maxStart) break
            val candNorm = normalizeDialogue(cue.text)
            if (candNorm.length < 6) continue
            val candWords = candNorm.split(' ').filter { it.length >= 2 }.toSet()
            if (candWords.size < 2) continue
            val overlap = refWords.count { it in candWords }
            if (overlap == 0) continue
            val union = refWords.size + candWords.size - overlap
            val score = overlap.toDouble() / union.coerceAtLeast(1).toDouble()
            if (score > bestScore) {
                bestScore = score
                bestCue = cue
            }
        }

        if (bestCue == null || bestScore < 0.55) return null
        val deltaMs = positionMs - bestCue.startMs
        if (observedDeltas.size >= 12) observedDeltas.removeFirst()
        observedDeltas.addLast(deltaMs)

        if (observedDeltas.size < 3) return null
        val sorted = observedDeltas.sorted()
        val median = sorted[sorted.size / 2]
        val cluster = sorted.filter { abs(it - median) <= 600L }
        if (cluster.size < 3) return null

        val avg = cluster.sum().toDouble() / cluster.size.toDouble()
        return ((avg / 50.0).roundToLong()) * 50L
    }

    private fun normalizeDialogue(raw: String): String {
        return raw.lowercase(Locale.US)
            .replace(Regex("\\[[^\\]]*\\]|\\([^)]*\\)"), " ")
            .replace(Regex("[^a-z0-9\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }
}

fun formatSubtitleOffset(offsetMs: Long): String {
    val sec = offsetMs / 1000.0
    val sign = if (offsetMs >= 0L) "+" else ""
    return String.format(Locale.US, "%s%.2fs", sign, sec)
}
