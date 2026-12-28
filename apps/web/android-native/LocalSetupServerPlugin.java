package com.normandytv.app;

import android.os.Handler;
import android.os.Looper;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Ephemeral, one-time-use local HTTP server for zero-typing Android TV setup.
 * Binds only while the "Link This TV with Phone" QR modal is open (5 min max),
 * validates a cryptographic per-session token, forwards received setup config
 * to the WebView via the "setupReceived" event, and immediately shuts down.
 */
@CapacitorPlugin(name = "LocalSetupServerPlugin")
public class LocalSetupServerPlugin extends Plugin {
    private static final int PREFERRED_PORT = 8788;
    private static final int MAX_BODY_BYTES = 65_536;
    private static final long SESSION_TTL_MS = 5 * 60 * 1000L;
    private static final int SOCKET_TIMEOUT_MS = 5_000;

    private final Object lock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private String activeToken;
    private Runnable expiryTask;
    private volatile boolean running = false;

    @PluginMethod
    public void startServer(PluginCall call) {
        stopInternal();

        String lanIp = detectLanIpv4();
        if (lanIp == null || lanIp.isEmpty()) {
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("error", "No local Wi-Fi or Ethernet IP address detected on this TV.");
            call.resolve(err);
            return;
        }

        try {
            ServerSocket sock;
            try {
                sock = new ServerSocket(PREFERRED_PORT, 8, InetAddress.getByName("0.0.0.0"));
            } catch (IOException busy) {
                sock = new ServerSocket(0, 8, InetAddress.getByName("0.0.0.0"));
            }
            int port = sock.getLocalPort();
            String token = generateHexToken(12);

            synchronized (lock) {
                serverSocket = sock;
                activeToken = token;
                running = true;
            }

            expiryTask = this::stopInternal;
            mainHandler.postDelayed(expiryTask, SESSION_TTL_MS);

            final ServerSocket boundSocket = sock;
            acceptThread = new Thread(() -> acceptLoop(boundSocket, token), "citadel-local-setup");
            acceptThread.setDaemon(true);
            acceptThread.start();

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("ip", lanIp);
            ret.put("port", port);
            ret.put("token", token);
            ret.put("url", "http://" + lanIp + ":" + port + "/?t=" + token);
            ret.put("expiresInSec", (int) (SESSION_TTL_MS / 1000L));
            call.resolve(ret);
        } catch (Exception e) {
            stopInternal();
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("error", "Failed to start local setup server: " + e.getMessage());
            call.resolve(err);
        }
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        stopInternal();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }

    private void stopInternal() {
        running = false;
        ServerSocket toClose;
        Runnable toCancel;
        synchronized (lock) {
            toClose = serverSocket;
            serverSocket = null;
            activeToken = null;
            toCancel = expiryTask;
            expiryTask = null;
            acceptThread = null;
        }
        if (toCancel != null) {
            mainHandler.removeCallbacks(toCancel);
        }
        if (toClose != null) {
            try {
                toClose.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void acceptLoop(ServerSocket sock, String sessionToken) {
        while (running && !sock.isClosed()) {
            try {
                Socket client = sock.accept();
                Thread worker = new Thread(() -> handleClient(client, sessionToken), "citadel-setup-req");
                worker.setDaemon(true);
                worker.start();
            } catch (IOException e) {
                if (!running || sock.isClosed()) {
                    break;
                }
            }
        }
    }

    private boolean tokenMatches(String provided, String expected) {
        if (provided == null || expected == null || provided.isEmpty() || expected.isEmpty()) {
            return false;
        }
        return MessageDigest.isEqual(
            provided.getBytes(StandardCharsets.UTF_8),
            expected.getBytes(StandardCharsets.UTF_8)
        );
    }

    private void handleClient(Socket socket, String sessionToken) {
        try (Socket s = socket) {
            s.setSoTimeout(SOCKET_TIMEOUT_MS);
            InputStream rawIn = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            String headerBlock = readHeaders(rawIn);
            if (headerBlock == null || headerBlock.isEmpty()) {
                return;
            }
            String[] lines = headerBlock.split("\r\n");
            if (lines.length == 0) {
                return;
            }
            String[] reqParts = lines[0].split(" ");
            if (reqParts.length < 2) {
                writeResponse(out, 400, "Bad Request", "application/json", "{\"ok\":false}");
                return;
            }
            String method = reqParts[0].toUpperCase(Locale.US);
            String fullTarget = reqParts[1];
            String path = fullTarget;
            String query = "";
            int qIdx = fullTarget.indexOf('?');
            if (qIdx >= 0) {
                path = fullTarget.substring(0, qIdx);
                query = fullTarget.substring(qIdx + 1);
            }
            Map<String, String> queryParams = parseQuery(query);
            int contentLength = 0;
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) {
                    String name = lines[i].substring(0, colon).trim().toLowerCase(Locale.US);
                    String val = lines[i].substring(colon + 1).trim();
                    if ("content-length".equals(name)) {
                        try {
                            contentLength = Math.max(0, Integer.parseInt(val));
                        } catch (NumberFormatException ignored) {
                            contentLength = 0;
                        }
                    }
                }
            }

            if ("OPTIONS".equals(method)) {
                writeCorsPreflight(out);
                return;
            }

            if ("GET".equals(method) && "/status".equals(path)) {
                writeResponse(out, 200, "OK", "application/json", "{\"ok\":true,\"service\":\"citadel-local-setup\"}");
                return;
            }

            String providedToken = queryParams.get("t");
            if (!tokenMatches(providedToken, sessionToken)) {
                writeResponse(out, 403, "Forbidden", "text/html; charset=utf-8",
                    buildErrorPage("Invalid or expired QR link. Refresh the QR code on your TV and scan again."));
                return;
            }

            if ("GET".equals(method) && ("/".equals(path) || "/pair".equals(path))) {
                writeResponse(out, 200, "OK", "text/html; charset=utf-8", buildSetupPage(sessionToken));
                return;
            }

            if ("POST".equals(method) && "/apply".equals(path)) {
                if (contentLength <= 0 || contentLength > MAX_BODY_BYTES) {
                    writeResponse(out, 400, "Bad Request", "application/json",
                        "{\"ok\":false,\"error\":\"Invalid payload size\"}");
                    return;
                }
                byte[] bodyBytes = readExactBytes(rawIn, contentLength);
                if (bodyBytes == null) {
                    writeResponse(out, 400, "Bad Request", "application/json",
                        "{\"ok\":false,\"error\":\"Incomplete request body\"}");
                    return;
                }
                String payloadJson = new String(bodyBytes, StandardCharsets.UTF_8).trim();
                if (!payloadJson.startsWith("{")) {
                    writeResponse(out, 400, "Bad Request", "application/json",
                        "{\"ok\":false,\"error\":\"Expected JSON object\"}");
                    return;
                }

                // Atomically consume the one-time token before forwarding to WebView.
                boolean accepted = false;
                synchronized (lock) {
                    if (running && tokenMatches(sessionToken, activeToken)) {
                        activeToken = null;
                        running = false;
                        accepted = true;
                    }
                }
                if (!accepted) {
                    writeResponse(out, 410, "Gone", "application/json",
                        "{\"ok\":false,\"error\":\"Setup code already used or expired\"}");
                    return;
                }

                writeResponse(out, 200, "OK", "application/json", "{\"ok\":true}");
                final String forwarded = payloadJson;
                mainHandler.post(() -> {
                    JSObject event = new JSObject();
                    event.put("payloadJson", forwarded);
                    notifyListeners("setupReceived", event);
                    stopInternal();
                });
                return;
            }

            writeResponse(out, 404, "Not Found", "application/json", "{\"ok\":false}");
        } catch (Exception ignored) {
        }
    }

    private String readHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int matched = 0;
        int b;
        while ((b = in.read()) != -1) {
            buf.write(b);
            if (buf.size() > 16_384) {
                return null;
            }
            if ((matched == 0 || matched == 2) && b == '\r') {
                matched++;
            } else if ((matched == 1 || matched == 3) && b == '\n') {
                matched++;
                if (matched == 4) {
                    return buf.toString(StandardCharsets.UTF_8.name());
                }
            } else {
                matched = (b == '\r') ? 1 : 0;
            }
        }
        return null;
    }

    private byte[] readExactBytes(InputStream in, int length) throws IOException {
        byte[] data = new byte[length];
        int offset = 0;
        while (offset < length) {
            int n = in.read(data, offset, length - offset);
            if (n < 0) return null;
            offset += n;
        }
        return data;
    }

    private void writeCorsPreflight(OutputStream out) throws IOException {
        String resp = "HTTP/1.1 204 No Content\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
            + "Access-Control-Allow-Headers: Content-Type\r\n"
            + "Access-Control-Allow-Private-Network: true\r\n"
            + "Connection: close\r\n\r\n";
        out.write(resp.getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private void writeResponse(OutputStream out, int code, String reason, String contentType, String body)
        throws IOException {
        byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
        String headers = "HTTP/1.1 " + code + " " + reason + "\r\n"
            + "Content-Type: " + contentType + "\r\n"
            + "Content-Length: " + bodyBytes.length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Access-Control-Allow-Private-Network: true\r\n"
            + "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        out.write(bodyBytes);
        out.flush();
    }

    private Map<String, String> parseQuery(String query) {
        Map<String, String> out = new HashMap<>();
        if (query == null || query.isEmpty()) return out;
        for (String part : query.split("&")) {
            int eq = part.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(part.substring(0, eq), StandardCharsets.UTF_8.name());
                    String v = URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8.name());
                    out.put(k, v);
                } catch (Exception ignored) {
                }
            }
        }
        return out;
    }

    private String generateHexToken(int numBytes) {
        byte[] bytes = new byte[numBytes];
        new SecureRandom().nextBytes(bytes);
        StringBuilder sb = new StringBuilder(numBytes * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    private String detectLanIpv4() {
        String best = null;
        int bestScore = -1;
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces == null) return null;
            for (NetworkInterface nif : Collections.list(ifaces)) {
                if (!nif.isUp() || nif.isLoopback() || nif.isVirtual()) continue;
                String name = nif.getName() != null ? nif.getName().toLowerCase(Locale.US) : "";
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (!(addr instanceof Inet4Address)) continue;
                    if (addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null || ip.isEmpty()) continue;
                    int score = 1;
                    if (ip.startsWith("192.168.")) score += 10;
                    else if (ip.startsWith("10.")) score += 8;
                    else if (ip.startsWith("172.")) score += 6;
                    if (name.startsWith("wlan") || name.startsWith("eth")) score += 5;
                    if (score > bestScore) {
                        bestScore = score;
                        best = ip;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return best;
    }

    private String buildErrorPage(String message) {
        return "<!doctype html><html><head><meta charset='utf-8'>"
            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<title>Citadel TV Setup</title>"
            + "<style>body{margin:0;background:#09090b;color:#f4f4f5;font-family:system-ui,sans-serif;"
            + "display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}"
            + ".card{max-width:420px;width:100%;background:#18181b;border:1px solid #27272a;"
            + "border-radius:20px;padding:24px;text-align:center}p{color:#fca5a5;font-size:14px}</style>"
            + "</head><body><div class='card'><h2>Citadel TV</h2><p>" + message + "</p></div></body></html>";
    }

    private String buildSetupPage(String token) {
        return "<!doctype html><html lang='en'><head><meta charset='utf-8'>"
            + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<title>Connect Citadel TV</title>"
            + "<style>"
            + "*{box-sizing:border-box}"
            + "body{margin:0;background:#09090b;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;padding:20px}"
            + ".card{max-width:440px;margin:0 auto;background:#121216;border:1px solid rgba(255,255,255,.12);border-radius:24px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.6)}"
            + "h1{margin:0 0 8px;font-size:21px}p{margin:0 0 14px;font-size:13px;color:#a1a1aa;line-height:1.5}"
            + "label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#d4d4d8;margin:16px 0 6px}"
            + "input{width:100%;border-radius:14px;border:1px solid rgba(255,255,255,.16);background:#09090b;color:#fff;padding:12px;font-size:14px}"
            + "button,.appbtn{display:block;width:100%;text-align:center;text-decoration:none;margin-top:12px;border:0;border-radius:14px;background:#34d399;color:#052e16;font-size:15px;font-weight:800;padding:13px;cursor:pointer}"
            + ".sec{background:#27272a;color:#fff;border:1px solid rgba(255,255,255,.12)}"
            + ".sep{text-align:center;color:#71717a;font-size:11px;text-transform:uppercase;margin:18px 0 6px}"
            + ".msg{margin-top:14px;padding:12px;border-radius:12px;font-size:13px;display:none}"
            + ".ok{background:rgba(52,211,153,.14);border:1px solid rgba(52,211,153,.4);color:#a7f3d0}"
            + ".err{background:rgba(244,63,94,.14);border:1px solid rgba(244,63,94,.4);color:#fecdd3}"
            + ".tip{margin-top:16px;padding:12px;border-radius:12px;background:rgba(255,255,255,.04);font-size:12px;color:#a1a1aa;line-height:1.45}"
            + "</style></head><body><div class='card'>"
            + "<h1>Connect Your TV</h1>"
            + "<p id='lead'>Tap below to finish pairing in one step — no setup code to copy or paste.</p>"
            + "<a id='openApp' class='appbtn' href='#'>Open in Citadel App (1-Tap)</a>"
            + "<div id='msg' class='msg'></div>"
            + "<form id='webForm'><div class='sep'>or continue in web app</div>"
            + "<label for='appUrl'>Citadel Web App URL</label>"
            + "<input id='appUrl' type='url' required placeholder='https://your-app.pages.dev'>"
            + "<button type='submit' class='sec'>Continue in Citadel Web App</button></form>"
            + "<div class='tip' id='tip'><b>Fastest way:</b> Open Citadel TV on this phone &rarr; <b>Profiles &rarr; Approve a TV</b> and scan the QR code on your TV screen.</div>"
            + "</div>"
            + "<script>"
            + "const wf=document.getElementById('webForm'),m=document.getElementById('msg'),openApp=document.getElementById('openApp'),appInput=document.getElementById('appUrl'),tip=document.getElementById('tip');"
            + "const STORE_KEY='citadel:last-app-url';"
            + "function show(t,ok){m.textContent=t;m.className='msg '+(ok?'ok':'err');m.style.display='block';}"
            + "function decodeB64Url(s){const p=s.replace(/-/g,'+').replace(/_/g,'/');const pad=p.length%4?'='.repeat(4-p.length%4):'';return decodeURIComponent(Array.from(atob(p+pad),c=>'%'+c.charCodeAt(0).toString(16).padStart(2,'0')).join(''));}"
            + "async function sendPayload(obj){const r=await fetch('/apply?t=" + token + "',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)});const j=await r.json();if(!r.ok||!j.ok)throw new Error(j.error||'Rejected');return j;}"
            + "try{const saved=localStorage.getItem(STORE_KEY);if(saved)appInput.value=saved;}catch(_){}"
            + "const h=window.location.hash||'';const km=h.match(/(?:^|[#&])k=([^&]+)/i);const ephKey=km&&km[1]?decodeURIComponent(km[1]):'';"
            + "const deepParams=new URLSearchParams({tv:window.location.host,t:'" + token + "'});if(ephKey)deepParams.set('k',ephKey);openApp.href='citadel-tv://pair?'+deepParams.toString();"
            + "const am=h.match(/(?:^|[#&])apply=([^&]+)/i);"
            + "if(am&&am[1]){openApp.style.display='none';wf.style.display='none';tip.style.display='none';document.getElementById('lead').textContent='Finishing setup on your TV...';show('Sending encrypted setup to your TV...',true);"
            + "try{const payload=JSON.parse(decodeB64Url(am[1]));sendPayload(payload).then(()=>{document.getElementById('lead').textContent='Connected! You can close this tab.';show('Connected! Look at your TV screen now.',true);history.replaceState(null,'',window.location.pathname+window.location.search);}).catch((err)=>{show(err.message||'Could not reach TV on Wi-Fi.',false);openApp.style.display='block';wf.style.display='block';tip.style.display='block';});}catch(err){show('Invalid setup handoff payload.',false);openApp.style.display='block';wf.style.display='block';tip.style.display='block';}}"
            + "wf.addEventListener('submit',(e)=>{e.preventDefault();const raw=appInput.value.trim().replace(/\\/+$/,'');if(!/^https?:\\/\\//i.test(raw)){show('Enter your Citadel Web App URL starting with https://',false);return;}try{localStorage.setItem(STORE_KEY,raw);}catch(_){}const qp=new URLSearchParams({'tv-setup':'" + token + "',tv:window.location.host});window.location.href=raw+'/?'+qp.toString()+(ephKey?'#k='+encodeURIComponent(ephKey):'');});"
            + "</script></body></html>";
    }
}
