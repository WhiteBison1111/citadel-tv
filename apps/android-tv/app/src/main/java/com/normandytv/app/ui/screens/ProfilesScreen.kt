package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudSync
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.TvSectionHeader

@Composable
fun ProfilesScreen(
    state: AppUiState,
    accentColor: Color,
    onSelectProfile: (String) -> Unit,
    onOpenQrSetup: () -> Unit,
    onSyncNow: () -> Unit,
    onSignOut: () -> Unit,
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(22.dp),
        modifier = Modifier
            .fillMaxSize()
            .padding(start = 82.dp, end = 32.dp, top = 26.dp),
    ) {
        Text("Profiles & Cloud Sync", color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Black)

        // Account / Linking Card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(CitadelColors.Surface)
                .padding(20.dp),
        ) {
            Text(
                if (state.supabase.isSignedIn) "Signed in as ${state.supabase.email.ifBlank { "Account" }}" else "Not linked to Cloud Sync yet",
                color = Color.White,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                if (state.workerConfigured) "Worker: ${state.byok.customWorkerUrl}" else "Scan the Local Wi-Fi QR code with your phone to send Worker URL, Cloud Sync, sign-in & API keys with zero TV typing.",
                color = CitadelColors.TextSecondary,
                fontSize = 12.sp,
            )
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TvPillButton(
                    label = "Link This TV with Phone (Show QR)",
                    icon = Icons.Rounded.QrCode2,
                    selected = true,
                    accentColor = CitadelColors.Emerald,
                    onClick = onOpenQrSetup,
                )
                if (state.supabase.isSignedIn) {
                    TvPillButton(
                        label = if (state.syncStatus == "syncing") "Syncing..." else "Sync from Cloud Now",
                        icon = Icons.Rounded.CloudSync,
                        accentColor = accentColor,
                        onClick = onSyncNow,
                    )
                    TvPillButton(
                        label = "Sign Out",
                        icon = Icons.Rounded.Logout,
                        accentColor = CitadelColors.Rose,
                        onClick = onSignOut,
                    )
                }
            }
        }

        // Profiles Row
        Column {
            TvSectionHeader("Who's Watching?")
            LazyRow(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                items(state.profiles, key = { it.id }) { p ->
                    val active = p.id == state.activeProfileId
                    TvFocusableCard(accentColor = accentColor, modifier = Modifier.width(150.dp), onClick = { onSelectProfile(p.id) }) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier.padding(18.dp).fillMaxWidth(),
                        ) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(64.dp)
                                    .clip(CircleShape)
                                    .background(if (active) accentColor else Color(0xFF27272A)),
                            ) {
                                Icon(Icons.Rounded.Person, null, tint = if (active) Color(0xFF09090B) else Color.White, modifier = Modifier.size(34.dp))
                            }
                            Spacer(Modifier.height(10.dp))
                            Text(p.name, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                            Text(
                                if (p.isKids) "KIDS PROFILE" else if (active) "ACTIVE" else "STANDARD",
                                color = if (p.isKids) CitadelColors.Sky else CitadelColors.TextSecondary,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }
            }
        }
    }
}
