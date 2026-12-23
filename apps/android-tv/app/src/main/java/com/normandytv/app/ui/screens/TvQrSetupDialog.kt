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
    var subtitle by remember { mutableStateOf("Starting setup...") }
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

    LaunchedEffect(state.workerConfigured, nonce) {
        localServer.value?.stop()
        localServer.value = null
        qrBitmap = null
        displayCode = null
        errorMsg = null
        secondsLeft = 300

        if (!state.workerConfigured) {
            subtitle = "Zero-Typing Local Wi-Fi Setup"
            val server = LocalSetupServer { payload: LocalSetupPayload ->
                subtitle = "Applying setup..."
                vm.applyLocalSetupPayload(payload) { ok, msg ->
                    if (ok) {
                        if (msg.contains("synced", true)) onClose() else nonce++
                    } else {
                        errorMsg = msg
                    }
                }
            }
            localServer.value = server
            val start = server.start()
            if (start.ok && start.url != null) {
                qrBitmap = QrAuthCrypto.generateQrBitmap(start.url, 420)
                subtitle = "Scan with your phone's camera on the same Wi-Fi, paste your Setup Code, and tap Send to TV."
            } else {
                errorMsg = start.error ?: "Could not start local setup server."
            }
        } else {
            subtitle = "Creating secure Phone Sign-In QR..."
            runCatching {
                val res = vm.workerApi.startTvQrLogin("Android TV")
                val ephKey = QrAuthCrypto.generateEphemeralQrKey()
                val base = res.approveUrlBase.ifBlank { state.byok.appWebUrl }.trimEnd('/')
                if (base.isBlank()) error("Web approval URL not configured yet (set APP_WEB_URL on Worker).")
                val url = "$base/?tv-login=${URLEncoder.encode(res.code, "UTF-8")}#k=${URLEncoder.encode(ephKey, "UTF-8")}"
                qrBitmap = QrAuthCrypto.generateQrBitmap(url, 420)
                displayCode = res.code.chunked(3).joinToString("-")
                subtitle = "Scan with your phone camera, confirm the code matches, and tap Approve."

                while (secondsLeft > 0) {
                    delay(2000L)
                    secondsLeft = (secondsLeft - 2).coerceAtLeast(0)
                    val poll = runCatching { vm.workerApi.pollTvQrLogin(res.code, res.pollSecret) }.getOrNull() ?: continue
                    if (poll.status == "approved" && poll.encryptedBlob != null) {
                        val decrypted = QrAuthCrypto.decryptQrAuthPayload(poll.encryptedBlob, ephKey)
                        vm.applyQrHandoff(decrypted)
                        onClose()
                        return@runCatching
                    }
                    if (poll.status == "expired") {
                        errorMsg = "QR code expired. Click Regenerate."
                        return@runCatching
                    }
                }
            }.onFailure { err ->
                errorMsg = err.message ?: "Could not start Phone Sign-In QR."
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
                if (state.workerConfigured) "Sign In with Phone (QR)" else "Link This TV with Phone",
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
                    Spacer(Modifier.height(12.dp))
                    Text(code, color = Color.White, fontWeight = FontWeight.Black, fontSize = 26.sp, letterSpacing = 4.sp)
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
