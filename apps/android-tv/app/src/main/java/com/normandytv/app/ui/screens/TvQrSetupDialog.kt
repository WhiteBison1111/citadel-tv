package com.normandytv.app.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.BuildConfig
import com.normandytv.app.data.LocalSetupPayload
import com.normandytv.app.data.LocalSetupServer
import com.normandytv.app.data.QrAuthCrypto
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.AppViewModel
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvPillButton
import kotlinx.coroutines.delay
import java.net.URLEncoder

@Composable
fun TvQrSetupDialog(
    state: AppUiState,
    vm: AppViewModel,
    accentColor: Color,
    onClose: () -> Unit,
) {
    var qrBitmap by remember { mutableStateOf<ImageBitmap?>(null) }
    var subtitle by remember { mutableStateOf("Preparing one-step setup...") }
    var displayCode by remember { mutableStateOf<String?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var nonce by remember { mutableIntStateOf(0) }
    var secondsLeft by remember { mutableIntStateOf(300) }
    val localServer = remember { mutableStateOf<LocalSetupServer?>(null) }

    DisposableEffect(Unit) {
        onDispose {
            localServer.value?.stop()
            localServer.value = null
        }
    }

    LaunchedEffect(nonce) {
        localServer.value?.stop()
        localServer.value = null
        qrBitmap = null
        displayCode = null
        errorMsg = null
        secondsLeft = 300

        val ephKey = QrAuthCrypto.generateEphemeralQrKey()
        val encKey = URLEncoder.encode(ephKey, "UTF-8")

        // Always start the local LAN setup server as a fast same-Wi-Fi path & fallback
        val server = LocalSetupServer { payload: LocalSetupPayload ->
            subtitle = "Applying setup..."
            vm.applyLocalSetupPayload(payload, ephKey) { ok, msg ->
                if (ok) {
                    if (msg.contains("synced", true) || msg.contains("connected", true)) {
                        onClose()
                    } else {
                        subtitle = msg
                    }
                } else {
                    errorMsg = msg
                }
            }
        }
        localServer.value = server
        val localStart = server.start()
        val lanHost = if (localStart.ok && localStart.ip != null && localStart.port > 0) {
            "${localStart.ip}:${localStart.port}"
        } else null
        val lanToken = if (localStart.ok) localStart.token else null

        // If Worker is configured, also start the relay and bind SHA-256(ephKey) to the code server-side
        val keyHash = QrAuthCrypto.hashEphemeralKey(ephKey)
        val relayStart = if (state.workerConfigured) {
            runCatching { vm.workerApi.startTvQrLogin("Android TV", keyHash) }.getOrNull()
        } else null

        val appBase = listOf(
            relayStart?.approveUrlBase.orEmpty(),
            state.byok.appWebUrl,
            BuildConfig.DEFAULT_APP_URL,
        ).firstOrNull { it.isNotBlank() }?.trimEnd('/').orEmpty()

        val qrUrl = when {
            appBase.isNotBlank() && relayStart != null -> {
                val qs = buildList {
                    add("tv-login=${URLEncoder.encode(relayStart.code, "UTF-8")}")
                    if (lanHost != null && lanToken != null) {
                        add("tv=${URLEncoder.encode(lanHost, "UTF-8")}")
                        add("t=${URLEncoder.encode(lanToken, "UTF-8")}")
                    }
                }.joinToString("&")
                "$appBase/?$qs#k=$encKey"
            }
            appBase.isNotBlank() && lanHost != null && lanToken != null -> {
                "$appBase/?tv-setup=${URLEncoder.encode(lanToken, "UTF-8")}&tv=${URLEncoder.encode(lanHost, "UTF-8")}#k=$encKey"
            }
            lanHost != null && lanToken != null -> {
                "http://$lanHost/?t=${URLEncoder.encode(lanToken, "UTF-8")}#k=$encKey"
            }
            else -> null
        }

        if (qrUrl == null) {
            errorMsg = localStart.error ?: "Connect this TV to Wi-Fi or Ethernet to start pairing."
            return@LaunchedEffect
        }

        qrBitmap = QrAuthCrypto.generateQrBitmap(qrUrl, 420)
        if (relayStart != null) {
            displayCode = relayStart.code.chunked(3).joinToString("-")
            subtitle = "Scan with your phone camera, then tap Approve. No typing or passwords needed."
        } else if (appBase.isNotBlank()) {
            subtitle = "Scan with your phone on the same Wi-Fi, then tap Approve to send your account & settings."
        } else {
            subtitle = "Open Citadel TV on your phone → Profiles → Approve a TV and scan this QR (same Wi-Fi)."
        }

        if (relayStart != null) {
            while (secondsLeft > 0) {
                delay(2000L)
                secondsLeft = (secondsLeft - 2).coerceAtLeast(0)
                val poll = runCatching {
                    vm.workerApi.pollTvQrLogin(relayStart.code, relayStart.pollSecret)
                }.getOrNull() ?: continue
                if (poll.status == "approved" && poll.encryptedBlob != null) {
                    val decrypted = runCatching {
                        QrAuthCrypto.decryptQrAuthPayload(poll.encryptedBlob, ephKey)
                    }.getOrNull()
                    if (decrypted != null) {
                        vm.applyQrHandoff(decrypted)
                        onClose()
                    } else {
                        errorMsg = "Could not decrypt TV approval. Click Regenerate."
                    }
                    return@LaunchedEffect
                }
                if (poll.status == "expired") {
                    errorMsg = "QR code expired. Click Regenerate."
                    return@LaunchedEffect
                }
            }
        }
    }

    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xDD000000)),
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier
                .width(460.dp)
                .clip(RoundedCornerShape(26.dp))
                .background(Color(0xFF101016))
                .border(1.dp, CitadelColors.Border, RoundedCornerShape(26.dp))
                .padding(26.dp),
        ) {
            Text(
                "Pair This TV with Phone",
                color = Color.White,
                fontWeight = FontWeight.Black,
                fontSize = 20.sp,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                subtitle,
                color = CitadelColors.TextSecondary,
                fontSize = 12.sp,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(18.dp))

            if (errorMsg != null) {
                Text(errorMsg.orEmpty(), color = CitadelColors.Rose, fontSize = 12.sp, textAlign = TextAlign.Center)
                Spacer(Modifier.height(14.dp))
            } else if (qrBitmap != null) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(20.dp))
                        .background(Color.White)
                        .padding(12.dp),
                ) {
                    Image(bitmap = qrBitmap!!, contentDescription = "Setup QR Code", modifier = Modifier.size(210.dp))
                }
                displayCode?.let { code ->
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "Verify code: $code · No need to type",
                        color = CitadelColors.TextMuted,
                        fontWeight = FontWeight.Medium,
                        fontSize = 12.sp,
                        letterSpacing = 1.sp,
                    )
                }
            } else {
                CircularProgressIndicator(color = accentColor, modifier = Modifier.padding(40.dp))
            }

            Spacer(Modifier.height(18.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TvPillButton("Regenerate", accentColor, icon = Icons.Rounded.Refresh, onClick = { nonce++ })
                TvPillButton("Close", accentColor, icon = Icons.Rounded.Close, onClick = onClose)
            }
        }
    }
}
