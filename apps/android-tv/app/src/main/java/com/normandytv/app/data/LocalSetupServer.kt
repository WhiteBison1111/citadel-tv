package com.normandytv.app.data

import android.os.Handler
import android.os.Looper
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Collections
import java.util.Locale

data class LocalSetupStartResult(
    val ok: Boolean,
    val url: String? = null,
    val ip: String? = null,
    val port: Int = 0,
    val token: String? = null,
    val expiresInSec: Int = 300,
    val error: String? = null,
)

class LocalSetupServer(private val onPayload: (LocalSetupPayload) -> Unit) {
    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var serverSocket: ServerSocket? = null
    private var activeToken: String? = null
    private var expiryTask: Runnable? = null

    @Volatile
    private var running = false

    fun start(): LocalSetupStartResult {
        stop()
        val lanIp = detectLanIpv4()
            ?: return LocalSetupStartResult(
                ok = false,
                error = "No local Wi-Fi or Ethernet IP address detected on this TV.",
            )

        return try {
            val sock = try {
                ServerSocket(8788, 8, InetAddress.getByName("0.0.0.0"))
            } catch (_: Exception) {
                ServerSocket(0, 8, InetAddress.getByName("0.0.0.0"))
            }
            val port = sock.localPort
            val token = generateHexToken(12)

            synchronized(lock) {
                serverSocket = sock
                activeToken = token
                running = true
            }

            val expiry = Runnable { stop() }
            expiryTask = expiry
            mainHandler.postDelayed(expiry, 5 * 60 * 1000L)

            Thread({ acceptLoop(sock, token) }, "citadel-local-setup").apply {
                isDaemon = true
                start()
            }

            LocalSetupStartResult(
                ok = true,
                url = "http://$lanIp:$port/?t=$token",
                ip = lanIp,
                port = port,
                token = token,
                expiresInSec = 300,
            )
        } catch (e: Exception) {
            stop()
            LocalSetupStartResult(ok = false, error = "Failed to start local setup server: ${e.message}")
        }
    }

    fun stop() {
        running = false
        val toClose: ServerSocket?
        val toCancel: Runnable?
        synchronized(lock) {
            toClose = serverSocket
            serverSocket = null
            activeToken = null
            toCancel = expiryTask
            expiryTask = null
        }
        toCancel?.let { mainHandler.removeCallbacks(it) }
        runCatching { toClose?.close() }
    }

    private fun acceptLoop(sock: ServerSocket, sessionToken: String) {
        while (running && !sock.isClosed) {
            try {
                val client = sock.accept()
                Thread({ handleClient(client, sessionToken) }, "citadel-setup-req").apply {
                    isDaemon = true
                    start()
                }
            } catch (_: Exception) {
                if (!running || sock.isClosed) break
            }
        }
    }

    private fun tokenMatches(a: String?, b: String?): Boolean {
        if (a.isNullOrEmpty() || b.isNullOrEmpty()) return false
        return MessageDigest.isEqual(
            a.toByteArray(StandardCharsets.UTF_8),
            b.toByteArray(StandardCharsets.UTF_8),
        )
    }

    private fun handleClient(socket: Socket, sessionToken: String) {
        socket.use { sock ->
            runCatching {
                sock.soTimeout = 5000
                val rawIn = BufferedInputStream(sock.getInputStream())
                val out = sock.getOutputStream()
                val headerText = readHeaders(rawIn) ?: return
                val lines = headerText.split("\r\n")
                val parts = lines.firstOrNull()?.split(" ") ?: return
                if (parts.size < 2) return
                val method = parts[0].uppercase(Locale.US)
                val fullTarget = parts[1]
                val path = fullTarget.substringBefore('?')
                val query = parseQuery(fullTarget.substringAfter('?', ""))
                val contentLength = lines.drop(1)
                    .firstOrNull { it.lowercase(Locale.US).startsWith("content-length:") }
                    ?.substringAfter(':')
                    ?.trim()
                    ?.toIntOrNull() ?: 0

                if (method == "OPTIONS") {
                    writeResponse(out, 204, "No Content", "text/plain", "")
                    return
                }
                if (method == "GET" && path == "/status") {
                    writeResponse(out, 200, "OK", "application/json", """{"ok":true}""")
                    return
                }
                if (!tokenMatches(query["t"], sessionToken)) {
                    writeResponse(out, 403, "Forbidden", "text/html; charset=utf-8", errorHtml())
                    return
                }
                if (method == "GET" && (path == "/" || path == "/pair")) {
                    writeResponse(out, 200, "OK", "text/html; charset=utf-8", setupHtml(sessionToken))
                    return
                }
                if (method == "POST" && path == "/apply") {
                    if (contentLength <= 0 || contentLength > 65536) {
                        writeResponse(out, 400, "Bad Request", "application/json", """{"ok":false,"error":"Invalid payload size"}""")
                        return
                    }
                    val bodyBytes = readExact(rawIn, contentLength) ?: return
                    val body = bodyBytes.toString(StandardCharsets.UTF_8).trim()
                    val payload = runCatching { AppJson.decodeFromString<LocalSetupPayload>(body) }.getOrNull()
                    if (payload == null) {
                        writeResponse(out, 400, "Bad Request", "application/json", """{"ok":false,"error":"Invalid JSON"}""")
                        return
                    }
                    val accepted = synchronized(lock) {
                        if (running && tokenMatches(sessionToken, activeToken)) {
                            activeToken = null
                            running = false
                            true
                        } else false
                    }
                    if (!accepted) {
                        writeResponse(out, 410, "Gone", "application/json", """{"ok":false,"error":"Code already used or expired"}""")
                        return
                    }
                    writeResponse(out, 200, "OK", "application/json", """{"ok":true}""")
                    mainHandler.post {
                        onPayload(payload)
                        stop()
                    }
                    return
                }
                writeResponse(out, 404, "Not Found", "application/json", """{"ok":false}""")
            }
        }
    }

    private fun readHeaders(inStream: InputStream): String? {
        val buf = ByteArrayOutputStream()
        var matched = 0
        while (true) {
            val b = inStream.read()
            if (b == -1) return null
            buf.write(b)
            if (buf.size() > 16384) return null
            matched = when {
                (matched == 0 || matched == 2) && b == '\r'.code -> matched + 1
                (matched == 1 || matched == 3) && b == '\n'.code -> matched + 1
                b == '\r'.code -> 1
                else -> 0
            }
            if (matched == 4) return buf.toString("UTF-8")
        }
    }

    private fun readExact(inStream: InputStream, len: Int): ByteArray? {
        val out = ByteArray(len)
        var off = 0
        while (off < len) {
            val n = inStream.read(out, off, len - off)
            if (n == -1) return null
            off += n
        }
        return out
    }

    private fun writeResponse(out: OutputStream, code: Int, status: String, contentType: String, body: String) {
        val bodyBytes = body.toByteArray(StandardCharsets.UTF_8)
        val headers = "HTTP/1.1 $code $status\r\n" +
            "Content-Type: $contentType\r\n" +
            "Content-Length: ${bodyBytes.size}\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type\r\n" +
            "Access-Control-Allow-Private-Network: true\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n"
        out.write(headers.toByteArray(StandardCharsets.UTF_8))
        out.write(bodyBytes)
        out.flush()
    }

    private fun parseQuery(q: String): Map<String, String> {
        val map = mutableMapOf<String, String>()
        if (q.isBlank()) return map
        for (pair in q.split('&')) {
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8")
                val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                map[k] = v
            }
        }
        return map
    }

    private fun generateHexToken(numBytes: Int): String {
        val bytes = ByteArray(numBytes)
        SecureRandom().nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    private fun detectLanIpv4(): String? {
        var best: String? = null
        var bestScore = -1
        runCatching {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return null
            for (nif in Collections.list(ifaces)) {
                if (!nif.isUp || nif.isLoopback || nif.isVirtual) continue
                val name = (nif.name ?: "").lowercase(Locale.US)
                for (addr in Collections.list(nif.inetAddresses)) {
                    if (addr !is Inet4Address || addr.isLoopbackAddress || addr.isLinkLocalAddress) continue
                    val ip = addr.hostAddress ?: continue
                    var score = 1
                    if (ip.startsWith("192.168.")) score += 10
                    else if (ip.startsWith("10.")) score += 8
                    else if (ip.startsWith("172.")) score += 6
                    if (name.startsWith("wlan") || name.startsWith("eth")) score += 5
                    if (score > bestScore) {
                        bestScore = score
                        best = ip
                    }
                }
            }
        }
        return best
    }

    private fun errorHtml(): String =
        "<!doctype html><html><body style='background:#09090b;color:#fca5a5;font-family:system-ui;padding:40px;text-align:center'><h2>Citadel TV</h2><p>Invalid or expired QR link. Refresh the QR on your TV and scan again.</p></body></html>"

    private fun setupHtml(token: String): String =
        """<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Connect Citadel TV</title>
<style>*{box-sizing:border-box}body{margin:0;background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;padding:20px}.card{max-width:440px;margin:0 auto;background:#121216;border:1px solid rgba(255,255,255,.12);border-radius:24px;padding:24px}h1{margin:0 0 8px;font-size:21px}p{margin:0 0 14px;font-size:13px;color:#a1a1aa;line-height:1.5}label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#d4d4d8;margin:16px 0 6px}input{width:100%;border-radius:14px;border:1px solid rgba(255,255,255,.16);background:#09090b;color:#fff;padding:12px;font-size:14px}button,.appbtn{display:block;width:100%;text-align:center;text-decoration:none;margin-top:12px;border:0;border-radius:14px;background:#34d399;color:#052e16;font-size:15px;font-weight:800;padding:13px;cursor:pointer}.sec{background:#27272a;color:#fff;border:1px solid rgba(255,255,255,.12)}.msg{margin-top:14px;padding:12px;border-radius:12px;font-size:13px;display:none}.ok{background:rgba(52,211,153,.14);border:1px solid rgba(52,211,153,.4);color:#a7f3d0}.err{background:rgba(244,63,94,.14);border:1px solid rgba(244,63,94,.4);color:#fecdd3}.sep{text-align:center;color:#71717a;font-size:11px;text-transform:uppercase;margin:18px 0 6px}.tip{margin-top:16px;padding:12px;border-radius:12px;background:rgba(255,255,255,.04);font-size:12px;color:#a1a1aa;line-height:1.45}</style>
</head><body><div class='card'><h1>Connect Your TV</h1>
<p id='lead'>Tap below to finish pairing in one step — no setup code to copy or paste.</p>
<a id='openApp' class='appbtn' href='#'>Open in Citadel App (1-Tap)</a>
<div id='msg' class='msg'></div>
<form id='webForm'><div class='sep'>or continue in web app</div>
<label for='appUrl'>Citadel Web App URL</label>
<input id='appUrl' type='url' required placeholder='https://your-app.pages.dev'>
<button type='submit' class='sec'>Continue in Citadel Web App</button></form>
<div class='tip' id='tip'><b>Fastest way:</b> Open Citadel TV on this phone &rarr; <b>Profiles &rarr; Approve a TV</b> and scan the QR code on your TV screen.</div></div>
<script>const wf=document.getElementById('webForm'),m=document.getElementById('msg'),openApp=document.getElementById('openApp'),appInput=document.getElementById('appUrl'),tip=document.getElementById('tip');
const STORE_KEY='citadel:last-app-url';
function show(t,ok){m.textContent=t;m.className='msg '+(ok?'ok':'err');m.style.display='block';}
function decodeB64Url(s){const p=s.replace(/-/g,'+').replace(/_/g,'/');const pad=p.length%4?'='.repeat(4-p.length%4):'';return decodeURIComponent(Array.from(atob(p+pad),c=>'%'+c.charCodeAt(0).toString(16).padStart(2,'0')).join(''));}
async function sendPayload(obj){const r=await fetch('/apply?t=$token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)});const j=await r.json();if(!r.ok||!j.ok)throw new Error(j.error||'Rejected');return j;}
try{const saved=localStorage.getItem(STORE_KEY);if(saved)appInput.value=saved;}catch(_){}
const h=window.location.hash||'';const km=h.match(/(?:^|[#&])k=([^&]+)/i);const ephKey=km&&km[1]?decodeURIComponent(km[1]):'';
const deepParams=new URLSearchParams({tv:window.location.host,t:'$token'});if(ephKey)deepParams.set('k',ephKey);openApp.href='citadel-tv://pair?'+deepParams.toString();
const am=h.match(/(?:^|[#&])apply=([^&]+)/i);
if(am&&am[1]){openApp.style.display='none';wf.style.display='none';tip.style.display='none';document.getElementById('lead').textContent='Finishing setup on your TV...';show('Sending encrypted setup to your TV...',true);
try{const payload=JSON.parse(decodeB64Url(am[1]));sendPayload(payload).then(()=>{document.getElementById('lead').textContent='Connected! You can close this tab.';show('Connected! Look at your TV screen now.',true);history.replaceState(null,'',window.location.pathname+window.location.search);}).catch((err)=>{show(err.message||'Could not reach TV on Wi-Fi.',false);openApp.style.display='block';wf.style.display='block';tip.style.display='block';});}catch(err){show('Invalid setup handoff payload.',false);openApp.style.display='block';wf.style.display='block';tip.style.display='block';}}
wf.addEventListener('submit',(e)=>{e.preventDefault();const raw=appInput.value.trim().replace(/\/+$/,'');if(!/^https?:\/\//i.test(raw)){show('Enter your Citadel Web App URL starting with https://',false);return;}try{localStorage.setItem(STORE_KEY,raw);}catch(_){}const qp=new URLSearchParams({'tv-setup':'$token',tv:window.location.host});window.location.href=raw+'/?'+qp.toString()+(ephKey?'#k='+encodeURIComponent(ephKey):'');});</script></body></html>"""
}
