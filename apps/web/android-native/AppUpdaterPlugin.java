package com.normandytv.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

@CapacitorPlugin(name = "AppUpdaterPlugin")
public class AppUpdaterPlugin extends Plugin {
    private static final int MAX_REDIRECTS = 5;
    private static final long MIN_APK_BYTES = 1_000_000L;

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageManager pm = ctx.getPackageManager();
            String pkg = ctx.getPackageName();
            PackageInfo info = pm.getPackageInfo(pkg, 0);

            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            String versionName = info.versionName != null ? info.versionName : "1.0.0";
            boolean canInstall = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || pm.canRequestPackageInstalls();
            boolean isTelevision = false;
            try {
                UiModeManager uiModeManager =
                    (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
                isTelevision = uiModeManager != null
                    && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
            } catch (Exception ignored) {
            }

            JSObject ret = new JSObject();
            ret.put("versionName", versionName);
            ret.put("versionCode", versionCode);
            ret.put("packageName", pkg);
            ret.put("canRequestPackageInstalls", canInstall);
            ret.put("isTelevision", isTelevision);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read app info: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Context ctx = getContext();
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                ret.put("opened", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to open install permission settings: " + e.getMessage());
            }
        } else {
            ret.put("opened", false);
            ret.put("alreadyAllowed", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void fetchJson(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || !rawUrl.trim().toLowerCase(Locale.US).startsWith("https://")) {
            call.reject("URL must start with https://");
            return;
        }
        final String targetUrl = rawUrl.trim();
        try {
            URL parsed = new URL(targetUrl);
            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.US) : "";
            if (!host.equals("github.com")
                && !host.endsWith(".github.com")
                && !host.equals("githubusercontent.com")
                && !host.endsWith(".githubusercontent.com")) {
                call.reject("Host not allowed for native metadata fetch");
                return;
            }
        } catch (Exception e) {
            call.reject("Invalid URL: " + e.getMessage());
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openFollowingRedirects(targetUrl, MAX_REDIRECTS);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IllegalStateException("HTTP " + status);
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8 * 1024];
                int total = 0;
                int maxBytes = 128 * 1024;
                try (InputStream in = new BufferedInputStream(conn.getInputStream())) {
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > maxBytes) {
                            throw new IllegalStateException("Metadata response too large");
                        }
                        baos.write(buf, 0, n);
                    }
                }
                String body = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                call.resolve(new JSObject(body));
            } catch (Exception e) {
                call.reject("Native fetch failed: " + e.getMessage());
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || !rawUrl.trim().toLowerCase(Locale.US).startsWith("https://")) {
            call.reject("Update URL must start with https://");
            return;
        }
        final String targetUrl = rawUrl.trim();
        final String rawFileName = call.getString("fileName", "citadel-tv-update.apk");
        final String safeFileName = (rawFileName != null ? rawFileName : "citadel-tv-update.apk")
            .replaceAll("[^A-Za-z0-9._-]", "_");
        final String finalFileName = safeFileName.endsWith(".apk") ? safeFileName : (safeFileName + ".apk");
        final String expectedSha = call.getString("expectedSha256", "");
        final String expectedShaNorm = expectedSha != null ? expectedSha.trim().toLowerCase(Locale.US) : "";

        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(permIntent);
            } catch (Exception ignored) {
                // Return needsPermission either way so UI can guide the user.
            }
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needsPermission", true);
            ret.put("message", "Enable 'Install unknown apps' for Citadel TV, then tap Update again.");
            call.resolve(ret);
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            File apkFile = null;
            try {
                File updatesDir = new File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new IllegalStateException("Could not create update cache directory");
                }
                // Clear old cached APKs
                File[] existing = updatesDir.listFiles();
                if (existing != null) {
                    for (File old : existing) {
                        if (old.isFile() && old.getName().endsWith(".apk")) {
                            //noinspection ResultOfMethodCallIgnored
                            old.delete();
                        }
                    }
                }
                apkFile = new File(updatesDir, finalFileName);

                conn = openFollowingRedirects(targetUrl, MAX_REDIRECTS);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IllegalStateException("Download failed with HTTP " + status);
                }

                long totalBytes = conn.getContentLengthLong();
                MessageDigest sha256 = MessageDigest.getInstance("SHA-256");

                long downloaded = 0L;
                long lastEmit = 0L;
                byte[] buffer = new byte[16 * 1024];

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(apkFile)) {
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        sha256.update(buffer, 0, read);
                        downloaded += read;

                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 150) {
                            lastEmit = now;
                            int pct = totalBytes > 0
                                ? (int) Math.min(99, (downloaded * 100L) / totalBytes)
                                : 0;
                            emitProgress("downloading", pct, downloaded, totalBytes);
                        }
                    }
                    out.flush();
                }

                if (apkFile.length() < MIN_APK_BYTES) {
                    throw new IllegalStateException("Downloaded APK is too small (" + apkFile.length() + " bytes)");
                }

                // Verify ZIP/APK magic bytes: PK\x03\x04
                byte[] magic = new byte[4];
                try (FileInputStream fis = new FileInputStream(apkFile)) {
                    int n = fis.read(magic);
                    if (n < 4 || magic[0] != 0x50 || magic[1] != 0x4B || magic[2] != 0x03 || magic[3] != 0x04) {
                        throw new IllegalStateException("Downloaded file is not a valid APK package");
                    }
                }

                if (!expectedShaNorm.isEmpty()) {
                    String actualSha = bytesToHex(sha256.digest());
                    if (!actualSha.equalsIgnoreCase(expectedShaNorm)) {
                        throw new IllegalStateException("SHA-256 checksum mismatch for downloaded APK");
                    }
                }

                emitProgress("installing", 100, downloaded, totalBytes > 0 ? totalBytes : downloaded);

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK
                );
                ctx.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("filePath", apkFile.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                if (apkFile != null && apkFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    apkFile.delete();
                }
                call.reject("Update failed: " + e.getMessage());
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }).start();
    }

    private HttpURLConnection openFollowingRedirects(String initialUrl, int maxRedirects) throws Exception {
        String current = initialUrl;
        for (int i = 0; i <= maxRedirects; i++) {
            URL url = new URL(current);
            if (!"https".equalsIgnoreCase(url.getProtocol())) {
                throw new IllegalStateException("Redirected to non-HTTPS URL");
            }
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(60_000);
            conn.setRequestProperty("User-Agent", "CitadelTV-Android-Updater/1.0");
            conn.connect();

            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IllegalStateException("HTTP " + code + " redirect without Location header");
                }
                current = new URL(url, location.trim()).toString();
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("Too many redirects while downloading update");
    }

    private void emitProgress(String stage, int percent, long downloadedBytes, long totalBytes) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        notifyListeners("downloadProgress", data);
    }

    private static String bytesToHex(byte[] bytes) {
        char[] hexArray = "0123456789abcdef".toCharArray();
        char[] hexChars = new char[bytes.length * 2];
        for (int j = 0; j < bytes.length; j++) {
            int v = bytes[j] & 0xFF;
            hexChars[j * 2] = hexArray[v >>> 4];
            hexChars[j * 2 + 1] = hexArray[v & 0x0F];
        }
        return new String(hexChars);
    }
}
