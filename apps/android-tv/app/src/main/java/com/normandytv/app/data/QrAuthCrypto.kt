package com.normandytv.app.data

import android.graphics.Bitmap
import android.graphics.Color
import android.util.Base64
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

object QrAuthCrypto {
    private const val PAIR_PREFIX = "citadel-pair:"

    fun generateEphemeralQrKey(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    fun hashEphemeralKey(keyB64Url: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(keyB64Url.trim().toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun decodeBase64Url(input: String): ByteArray {
        val padded = input.trim().replace('-', '+').replace('_', '/')
        val rem = (4 - (padded.length % 4)) % 4
        return Base64.decode(padded + "=".repeat(rem), Base64.DEFAULT)
    }

    fun decryptQrAuthPayload(blob: EncryptedQrAuthBlob, keyB64Url: String): QrAuthHandoffPayload {
        val keyBytes = decodeBase64Url(keyB64Url)
        require(keyBytes.size == 32) { "Invalid ephemeral QR decryption key length" }
        val iv = Base64.decode(blob.ivB64, Base64.DEFAULT)
        val ct = Base64.decode(blob.ctB64, Base64.DEFAULT)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(128, iv))
        val plaintext = cipher.doFinal(ct).toString(Charsets.UTF_8)
        val payload = AppJson.decodeFromString<QrAuthHandoffPayload>(plaintext)
        if (payload.createdAt > 0L) {
            val ageMs = System.currentTimeMillis() - payload.createdAt
            require(ageMs <= 15L * 60_000L && ageMs >= -5L * 60_000L) {
                "QR sign-in payload expired. Please generate a fresh QR code."
            }
        }
        return payload
    }

    fun decodeDevicePairingCode(raw: String): DevicePairingPayload? {
        var candidate = raw.trim()
        if (candidate.isEmpty()) return null

        if (candidate.startsWith("http://", true) || candidate.startsWith("https://", true)) {
            val hashIdx = candidate.indexOf("#citadel-pair=")
            val queryIdx = candidate.indexOf("pair=")
            candidate = runCatching {
                when {
                    hashIdx >= 0 -> URLDecoder.decode(
                        candidate.substring(hashIdx + "#citadel-pair=".length).substringBefore('&'),
                        "UTF-8",
                    )
                    queryIdx >= 0 -> URLDecoder.decode(
                        candidate.substring(queryIdx + "pair=".length).substringBefore('&').substringBefore('#'),
                        "UTF-8",
                    )
                    else -> null
                }
            }.getOrNull() ?: return null
        }

        if (candidate.startsWith(PAIR_PREFIX, ignoreCase = true)) {
            candidate = candidate.substring(PAIR_PREFIX.length).trim()
        }

        val jsonText = if (candidate.startsWith("{")) {
            candidate
        } else {
            runCatching { decodeBase64Url(candidate).toString(Charsets.UTF_8) }.getOrNull() ?: return null
        }

        return runCatching {
            val obj = AppJson.decodeFromString<JsonObject>(jsonText)
            val w = obj["w"]?.jsonPrimitive?.contentOrNull ?: obj["workerUrl"]?.jsonPrimitive?.contentOrNull
            val a = obj["a"]?.jsonPrimitive?.contentOrNull ?: obj["appUrl"]?.jsonPrimitive?.contentOrNull
            val u = obj["u"]?.jsonPrimitive?.contentOrNull ?: obj["supabaseUrl"]?.jsonPrimitive?.contentOrNull
            val k = obj["k"]?.jsonPrimitive?.contentOrNull ?: obj["supabaseAnonKey"]?.jsonPrimitive?.contentOrNull
            val c = obj["c"]?.jsonPrimitive?.contentOrNull ?: obj["handoffCode"]?.jsonPrimitive?.contentOrNull
            val s = obj["s"]?.jsonPrimitive?.contentOrNull ?: obj["handoffSecret"]?.jsonPrimitive?.contentOrNull
            val ek = obj["ek"]?.jsonPrimitive?.contentOrNull ?: obj["handoffKey"]?.jsonPrimitive?.contentOrNull
            if (w.isNullOrBlank() && u.isNullOrBlank() && c.isNullOrBlank()) return null
            DevicePairingPayload(
                v = 1,
                workerUrl = w?.trim()?.trimEnd('/'),
                appUrl = a?.trim()?.trimEnd('/'),
                supabaseUrl = u?.trim()?.trimEnd('/'),
                supabaseAnonKey = k?.trim(),
                handoffCode = c?.trim()?.uppercase(),
                handoffSecret = s?.trim(),
                handoffKey = ek?.trim(),
            )
        }.getOrNull()
    }

    fun generateQrBitmap(content: String, sizePx: Int = 512): ImageBitmap {
        val hints = mapOf(EncodeHintType.MARGIN to 2)
        val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
        val pixels = IntArray(sizePx * sizePx)
        for (y in 0 until sizePx) {
            val rowOffset = y * sizePx
            for (x in 0 until sizePx) {
                pixels[rowOffset + x] = if (matrix.get(x, y)) Color.parseColor("#09090B") else Color.WHITE
            }
        }
        val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        bmp.setPixels(pixels, 0, sizePx, 0, 0, sizePx, sizePx)
        return bmp.asImageBitmap()
    }
}
