package com.normandytv.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.CloudSync
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.normandytv.app.ui.AppUiState
import com.normandytv.app.ui.components.ProfileAvatarBadge
import com.normandytv.app.ui.theme.CitadelColors
import com.normandytv.app.ui.theme.TvFocusableCard
import com.normandytv.app.ui.theme.TvPillButton
import com.normandytv.app.ui.theme.TvSectionHeader

@Composable
fun ProfilesScreen(
    state: AppUiState,
    accentColor: Color,
    onSelectProfile: (String) -> Unit,
    onReorderProfile: (String, Int) -> Unit,
    onSetDeviceDefault: (String?) -> Unit,
    onOpenQrSetup: () -> Unit,
    onSyncNow: () -> Unit,
    onSignOut: () -> Unit,
) {
    var managedProfileId by remember(state.activeProfileId, state.profiles) {
        mutableStateOf(
            if (state.profiles.any { it.id == state.activeProfileId }) state.activeProfileId
            else state.profiles.firstOrNull()?.id.orEmpty(),
        )
    }
    val managedIdx = state.profiles.indexOfFirst { it.id == managedProfileId }.coerceAtLeast(0)
    val managedProfile = state.profiles.getOrNull(managedIdx)

    LazyColumn(
        contentPadding = PaddingValues(start = 24.dp, end = 32.dp, top = 26.dp, bottom = 36.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        item(key = "header") {
            Text(
                "Profiles & Cloud Sync",
                color = Color.White,
                fontSize = 26.sp,
                fontWeight = FontWeight.Black,
            )
        }

        // Account / Linking Card
        item(key = "account_card") {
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
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    if (state.workerConfigured) "Worker: ${state.byok.customWorkerUrl}" else "Scan the Local Wi-Fi QR code with your phone to send Worker URL, Cloud Sync, sign-in & API keys with zero TV typing.",
                    color = CitadelColors.TextSecondary,
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(14.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    item(key = "link_qr") {
                        TvPillButton(
                            label = "Link TV (QR)",
                            icon = Icons.Rounded.QrCode2,
                            selected = true,
                            accentColor = CitadelColors.Emerald,
                            onClick = onOpenQrSetup,
                        )
                    }
                    if (state.supabase.isSignedIn) {
                        item(key = "sync_now") {
                            TvPillButton(
                                label = if (state.syncStatus == "syncing") "Syncing..." else "Sync Now",
                                icon = Icons.Rounded.CloudSync,
                                accentColor = accentColor,
                                onClick = onSyncNow,
                            )
                        }
                        item(key = "sign_out") {
                            TvPillButton(
                                label = "Sign Out",
                                icon = Icons.Rounded.Logout,
                                accentColor = CitadelColors.Rose,
                                onClick = onSignOut,
                            )
                        }
                    }
                }
            }
        }

        // Profiles Row
        item(key = "profiles_section") {
            Column {
                TvSectionHeader(
                    title = "Who's Watching?",
                    trailing = "Profile order syncs to account · TV default stays on this TV",
                )
                LazyRow(
                    contentPadding = PaddingValues(top = 6.dp, bottom = 6.dp, end = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    items(state.profiles, key = { it.id }) { p ->
                        val active = p.id == state.activeProfileId
                        val isDeviceDefault = p.id == state.deviceDefaultProfileId
                        TvFocusableCard(
                            accentColor = accentColor,
                            modifier = Modifier
                                .width(164.dp)
                                .onFocusChanged { if (it.isFocused) managedProfileId = p.id },
                            onClick = { onSelectProfile(p.id) },
                            onLongClick = { onSetDeviceDefault(p.id) },
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier.padding(16.dp).fillMaxWidth(),
                            ) {
                                ProfileAvatarBadge(profile = p, size = 64.dp, showKidsBadge = true)
                                Spacer(Modifier.height(10.dp))
                                Text(
                                    p.name,
                                    color = Color.White,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Spacer(Modifier.height(3.dp))
                                Text(
                                    when {
                                        p.isKids && active -> "KIDS · ACTIVE"
                                        p.isKids -> "KIDS PROFILE"
                                        active -> "ACTIVE"
                                        else -> "STANDARD"
                                    },
                                    color = when {
                                        p.isKids -> CitadelColors.Sky
                                        active -> accentColor
                                        else -> CitadelColors.TextSecondary
                                    },
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Bold,
                                )
                                if (isDeviceDefault) {
                                    Spacer(Modifier.height(6.dp))
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(50))
                                            .background(CitadelColors.Emerald.copy(alpha = 0.22f))
                                            .padding(horizontal = 8.dp, vertical = 2.dp),
                                    ) {
                                        Text(
                                            "DEFAULT ON THIS TV",
                                            color = CitadelColors.Emerald,
                                            fontSize = 8.sp,
                                            fontWeight = FontWeight.ExtraBold,
                                            maxLines = 1,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Manage Selected Profile (Order + Per-Device Default)
        if (managedProfile != null) {
            item(key = "manage_profile_bar") {
                val isManagedDefault = managedProfile.id == state.deviceDefaultProfileId
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(20.dp))
                        .background(CitadelColors.Surface)
                        .padding(18.dp),
                ) {
                    Text(
                        "Manage Profile: ${managedProfile.name}",
                        color = Color.White,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.height(3.dp))
                    Text(
                        "Profile order syncs to your account. TV default applies only to this TV.",
                        color = CitadelColors.TextSecondary,
                        fontSize = 11.sp,
                    )
                    Spacer(Modifier.height(12.dp))
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (state.profiles.size > 1 && managedIdx > 0) {
                            item(key = "move_left") {
                                TvPillButton(
                                    label = "Move Left",
                                    icon = Icons.Rounded.ChevronLeft,
                                    accentColor = accentColor,
                                    onClick = { onReorderProfile(managedProfile.id, -1) },
                                )
                            }
                        }
                        if (state.profiles.size > 1 && managedIdx < state.profiles.lastIndex) {
                            item(key = "move_right") {
                                TvPillButton(
                                    label = "Move Right",
                                    icon = Icons.Rounded.ChevronRight,
                                    accentColor = accentColor,
                                    onClick = { onReorderProfile(managedProfile.id, +1) },
                                )
                            }
                        }
                        item(key = "toggle_default") {
                            TvPillButton(
                                label = if (isManagedDefault) "Default on This TV ✓ (Clear)" else "Set as Default for This TV",
                                icon = Icons.Rounded.Star,
                                selected = isManagedDefault,
                                accentColor = CitadelColors.Emerald,
                                onClick = { onSetDeviceDefault(managedProfile.id) },
                            )
                        }
                    }
                }
            }
        }
    }
}
