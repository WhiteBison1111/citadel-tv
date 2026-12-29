package com.normandytv.app.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.normandytv.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

data class UpdateCheckResult(
    val latest: AppUpdateAsset? = null,
    val updateAvailable: Boolean = false,
    val error: String? = null,
)

class AppUpdater(private val context: Context, private val workerApi: WorkerApiClient) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    companion object {
        const val GITHUB_TV_META_URL =
            "https://github.com/WhiteBison1111/citadel-tv/releases/download/latest/android-tv-release.json"
    }

    fun canRequestPackageInstalls(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    fun openInstallPermissionSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { context.startActivity(intent) }
        }
    }

    suspend fun checkForUpdate(): UpdateCheckResult = withContext(Dispatchers.IO) {
        val fromWorker = runCatching { workerApi.fetchAppUpdateManifest(fresh = true) }.getOrNull()
        val asset = fromWorker?.androidTv ?: fetchDirectGitHubMeta()
        if (asset == null) {
            return@withContext UpdateCheckResult(error = "Could not reach release metadata.")
        }
        val available = asset.buildNumber > BuildConfig.VERSION_CODE
        UpdateCheckResult(latest = asset, updateAvailable = available)
    }

    private fun fetchDirectGitHubMeta(): AppUpdateAsset? = runCatching {
        val req = Request.Builder()
            .url(GITHUB_TV_META_URL)
            .header("User-Agent", "CitadelTV-AndroidTV/1.0")
            .build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return@use null
            AppJson.decodeFromString<AppUpdateAsset>(res.body?.string().orEmpty())
        }
    }.getOrNull()

    suspend fun downloadAndInstall(
        asset: AppUpdateAsset,
        onProgress: (Int, String) -> Unit,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        if (!canRequestPackageInstalls()) {
            openInstallPermissionSettings()
            return@withContext Result.failure(
                IllegalStateException("Enable 'Install unknown apps' for Citadel TV, then try again."),
            )
        }
        var apkFile: File? = null
        try {
            val dir = File(context.cacheDir, "updates").apply { mkdirs() }
            dir.listFiles()?.filter { it.extension == "apk" }?.forEach { it.delete() }
            val safeName = asset.fileName.replace(Regex("[^A-Za-z0-9._-]"), "_")
            apkFile = File(dir, if (safeName.endsWith(".apk")) safeName else "$safeName.apk")

            val expectedSha = asset.sha256?.trim()?.lowercase()
            if (expectedSha.isNullOrBlank() || !Regex("^[0-9a-f]{64}$").matches(expectedSha)) {
                error("Update metadata is missing a valid SHA-256 checksum")
            }
            val parsedAssetUri = runCatching { Uri.parse(asset.url) }.getOrNull()
            val assetHost = parsedAssetUri?.host?.lowercase().orEmpty()
            val trustedHost = assetHost == "github.com" ||
                assetHost == "objects.githubusercontent.com" ||
                assetHost == "release-assets.githubusercontent.com"
            if (parsedAssetUri?.scheme?.equals("https", true) != true || !trustedHost) {
                error("Untrusted update download URL")
            }

            onProgress(2, "Downloading ${asset.version}...")
            val req = Request.Builder()
                .url(asset.url)
                .header("User-Agent", "CitadelTV-AndroidTV/1.0")
                .build()
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Download failed (HTTP ${res.code})")
                val body = res.body ?: error("Empty download response")
                val total = body.contentLength()
                val sha = MessageDigest.getInstance("SHA-256")
                var downloaded = 0L
                var lastEmit = 0L
                val buf = ByteArray(16 * 1024)
                body.byteStream().use { ins ->
                    FileOutputStream(apkFile).use { outs ->
                        while (true) {
                            val n = ins.read(buf)
                            if (n == -1) break
                            outs.write(buf, 0, n)
                            sha.update(buf, 0, n)
                            downloaded += n
                            val now = System.currentTimeMillis()
                            if (now - lastEmit >= 120L) {
                                lastEmit = now
                                val pct = if (total > 0) ((downloaded * 100L) / total).toInt().coerceIn(0, 99) else 0
                                onProgress(pct, "Downloading... $pct%")
                            }
                        }
                    }
                }

                if (apkFile.length() < 1_000_000L) error("Downloaded APK appears incomplete")
                val magic = ByteArray(4)
                FileInputStream(apkFile).use { it.read(magic) }
                if (magic[0] != 0x50.toByte() || magic[1] != 0x4B.toByte() || magic[2] != 0x03.toByte() || magic[3] != 0x04.toByte()) {
                    error("Downloaded file is not a valid APK")
                }
                val actual = sha.digest().joinToString("") { "%02x".format(it) }
                if (!actual.equals(expectedSha, ignoreCase = true)) {
                    error("SHA-256 verification failed")
                }
            }

            onProgress(100, "Opening Android installer...")
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            Result.success(Unit)
        } catch (e: Exception) {
            apkFile?.delete()
            Result.failure(e)
        }
    }
}
