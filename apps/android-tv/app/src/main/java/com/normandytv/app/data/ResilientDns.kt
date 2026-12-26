package com.normandytv.app.data

import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URLEncoder
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Resilient DNS resolver for OkHttp & ExoPlayer:
 * 1. Fresh cache (60s for system DNS, 3 min for DoH)
 * 2. System DNS (IPv4 preferred ahead of IPv6 to avoid stalled IPv6 routes)
 * 3. Direct-IP DNS-over-HTTPS fallback (Cloudflare 1.1.1.1, then Google 8.8.8.8)
 * 4. Stale last-known-good IP cache (up to 30 min) to ride out transient ISP/router blips
 */
object ResilientDns : Dns {
    private const val SYSTEM_FRESH_MS = 60_000L
    private const val DOH_FRESH_MS = 3 * 60_000L
    private const val STALE_MAX_MS = 30 * 60_000L

    private data class CacheEntry(
        val addresses: List<InetAddress>,
        val freshUntilMs: Long,
        val staleUntilMs: Long,
    )

    private val cache = ConcurrentHashMap<String, CacheEntry>()
    private val ipv4LiteralRe = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")

    // Dedicated client using default Dns.SYSTEM strictly for numeric DoH IPs (no recursion).
    private val dohClient = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .build()

    private fun sortIpv4First(list: List<InetAddress>): List<InetAddress> =
        list.sortedBy { if (it is Inet4Address) 0 else 1 }

    private fun resolveViaDoh(host: String): List<InetAddress> {
        val encoded = runCatching { URLEncoder.encode(host, "UTF-8") }.getOrElse { host }
        val endpoints = listOf(
            "https://1.1.1.1/dns-query?name=$encoded&type=A",
            "https://8.8.8.8/resolve?name=$encoded&type=A",
        )
        for (url in endpoints) {
            val resolved = runCatching {
                val req = Request.Builder()
                    .url(url)
                    .header("Accept", "application/dns-json")
                    .get()
                    .build()
                dohClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@runCatching emptyList()
                    val body = res.body?.string().orEmpty()
                    if (body.isBlank()) return@runCatching emptyList()
                    val json = JSONObject(body)
                    val answers = json.optJSONArray("Answer") ?: return@runCatching emptyList()
                    val ips = mutableListOf<InetAddress>()
                    for (i in 0 until answers.length()) {
                        val obj = answers.optJSONObject(i) ?: continue
                        if (obj.optInt("type") != 1) continue
                        val data = obj.optString("data").trim()
                        if (data.isNotEmpty() && ipv4LiteralRe.matches(data)) {
                            runCatching { InetAddress.getByName(data) }.getOrNull()?.let(ips::add)
                        }
                    }
                    ips
                }
            }.getOrDefault(emptyList())
            if (resolved.isNotEmpty()) return resolved
        }
        return emptyList()
    }

    override fun lookup(hostname: String): List<InetAddress> {
        val host = hostname.trim().lowercase()
        if (host.isEmpty() || ipv4LiteralRe.matches(host) || host.contains(':')) {
            return Dns.SYSTEM.lookup(hostname)
        }

        val now = System.currentTimeMillis()
        val cached = cache[host]
        if (cached != null && now < cached.freshUntilMs) {
            return cached.addresses
        }

        val systemResult = runCatching { Dns.SYSTEM.lookup(hostname) }.getOrNull()
        if (!systemResult.isNullOrEmpty()) {
            val ordered = sortIpv4First(systemResult)
            cache[host] = CacheEntry(
                addresses = ordered,
                freshUntilMs = now + SYSTEM_FRESH_MS,
                staleUntilMs = now + STALE_MAX_MS,
            )
            return ordered
        }

        val dohResult = resolveViaDoh(host)
        if (dohResult.isNotEmpty()) {
            val ordered = sortIpv4First(dohResult)
            cache[host] = CacheEntry(
                addresses = ordered,
                freshUntilMs = now + DOH_FRESH_MS,
                staleUntilMs = now + STALE_MAX_MS,
            )
            return ordered
        }

        if (cached != null && now < cached.staleUntilMs) {
            return cached.addresses
        }

        throw UnknownHostException("Unable to resolve host $hostname (System DNS + DoH failed)")
    }
}
