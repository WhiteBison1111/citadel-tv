package com.normandytv.app.player

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.TransferListener
import java.util.concurrent.ConcurrentHashMap

/**
 * Pins the final resolved CDN URI after an HTTP redirect chain (e.g. Stremio addon -> TorBox API
 * -> signed edge node) so subsequent byte-range seeks (MKV Cues, resume seek) hit the CDN directly
 * instead of re-running multi-hop redirects on every range request. Automatically unpins and retries
 * once if the pinned signed URL expires (HTTP 4xx/5xx).
 */
@OptIn(UnstableApi::class)
class RedirectPinningDataSourceFactory(
    private val upstreamFactory: DataSource.Factory,
) : DataSource.Factory {
    private val pinnedUris = ConcurrentHashMap<String, Uri>()

    fun unpin(url: String) {
        pinnedUris.remove(url)
    }

    fun clear() {
        pinnedUris.clear()
    }

    override fun createDataSource(): DataSource =
        RedirectPinningDataSource(upstreamFactory.createDataSource(), pinnedUris)
}

@OptIn(UnstableApi::class)
private class RedirectPinningDataSource(
    private val upstream: DataSource,
    private val pinnedUris: ConcurrentHashMap<String, Uri>,
) : DataSource {

    private var activeUri: Uri? = null

    private fun shouldPin(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") return false
        val path = uri.path?.lowercase().orEmpty()
        return !path.endsWith(".m3u8") && !path.endsWith(".mpd")
    }

    override fun addTransferListener(transferListener: TransferListener) {
        upstream.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        val origUri = dataSpec.uri
        if (!shouldPin(origUri)) {
            val len = upstream.open(dataSpec)
            activeUri = upstream.uri ?: origUri
            return len
        }

        val origKey = origUri.toString()
        val pinned = pinnedUris[origKey]
        if (pinned != null) {
            try {
                val len = upstream.open(dataSpec.buildUpon().setUri(pinned).build())
                activeUri = upstream.uri ?: pinned
                return len
            } catch (_: HttpDataSource.HttpDataSourceException) {
                pinnedUris.remove(origKey)
                runCatching { upstream.close() }
            }
        }

        val len = upstream.open(dataSpec)
        val resolved = upstream.uri
        if (resolved != null && resolved != origUri) {
            if (pinnedUris.size >= 32) pinnedUris.clear()
            pinnedUris[origKey] = resolved
            activeUri = resolved
        } else {
            activeUri = resolved ?: origUri
        }
        return len
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
        upstream.read(buffer, offset, length)

    override fun getUri(): Uri? = activeUri ?: upstream.uri

    override fun getResponseHeaders(): Map<String, List<String>> = upstream.responseHeaders

    override fun close() {
        activeUri = null
        runCatching { upstream.close() }
    }
}
