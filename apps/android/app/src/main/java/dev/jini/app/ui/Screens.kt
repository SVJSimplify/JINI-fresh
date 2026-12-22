package dev.jini.app.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import dev.jini.app.JiniViewModel
import dev.jini.app.LinkState

@Composable
fun JiniApp(vm: JiniViewModel) {
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(vm.notice) {
        vm.notice?.let {
            snack.showSnackbar(it)
            vm.clearNotice()
        }
    }
    Scaffold(containerColor = J.Bg, snackbarHost = { SnackbarHost(snack) }) { pad ->
        Box(Modifier.padding(pad).fillMaxSize().imePadding()) {
            HudScreen(vm)
        }
    }
}

@Composable
private fun HudScreen(vm: JiniViewModel) {
    val ctx = LocalContext.current
    val reduced = rememberReducedMotion()
    var input by rememberSaveable { mutableStateOf("") }
    var listening by remember { mutableStateOf(false) }
    var speak by remember { mutableStateOf(vm.prefs.speak) }
    var tab by rememberSaveable { mutableStateOf(PanelTab.Log) }
    val frac = remember { Animatable(0f) }
    val voice = remember { Voice(ctx, { input = ""; vm.send(it) }, { listening = it }) }
    DisposableEffect(Unit) { onDispose { voice.shutdown() } }
    val permit = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) voice.listen() }

    // Survives rotation, so turning the phone does not read the last answer again.
    var spoken by rememberSaveable { mutableStateOf(0) }
    LaunchedEffect(vm.transcript.size) {
        val fresh = vm.transcript.size > spoken
        spoken = vm.transcript.size
        val last = vm.transcript.lastOrNull()
        if (fresh && speak && last != null && !last.fromUser) voice.speak(last.text)
    }

    Column(Modifier.fillMaxSize()) {
        TopBar(vm)
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().clipToBounds()) {
            HudBackdrop()
            HudCore(vm, listening, maxWidth, maxHeight)
            SwipePanel(vm, frac, reduced, maxHeight, tab, { tab = it }, Modifier.align(Alignment.BottomCenter))
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = {
                speak = !speak
                vm.prefs.speak = speak
            }) {
                Icon(if (speak) Icons.Filled.VolumeUp else Icons.Filled.VolumeOff, "Toggle voice replies", tint = if (speak) J.Cyan else J.Muted)
            }
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                modifier = Modifier.weight(1f),
                placeholder = { Text("COMMAND", color = J.Muted, fontFamily = J.Mono, letterSpacing = 2.sp) },
                singleLine = true,
                shape = RoundedCornerShape(4.dp),
                colors = fieldColors(),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { vm.send(input); input = "" })
            )
            IconButton(onClick = {
                if (listening) voice.stopListening()
                else if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) voice.listen()
                else permit.launch(Manifest.permission.RECORD_AUDIO)
            }) {
                Icon(Icons.Filled.Mic, "Voice input", tint = if (listening) J.Amber else J.Cyan)
            }
            IconButton(onClick = { vm.send(input); input = "" }, enabled = input.isNotBlank() && !vm.busy) {
                Icon(Icons.Filled.Send, "Send", tint = if (input.isNotBlank() && !vm.busy) J.Cyan else J.Muted)
            }
        }
    }
}

@Composable
private fun HudCore(vm: JiniViewModel, listening: Boolean, w: Dp, h: Dp) {
    val online = vm.link == LinkState.Connected
    val (label, col) = when {
        !online -> "OFFLINE" to J.Muted
        listening -> "LISTENING" to J.Amber
        vm.busy -> "PROCESSING" to J.Amber
        else -> "STANDBY" to J.Cyan
    }
    val orb = minOf(w * 0.74f, h * 0.42f)
    val lastReply = vm.transcript.lastOrNull { !it.fromUser }?.text
    Column(
        Modifier.fillMaxSize().padding(start = 16.dp, end = 16.dp, bottom = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(Modifier.height(8.dp))
        ArcReactor(active = online, busy = vm.busy || listening, size = orb)
        Text(label, color = col, fontSize = 13.sp, fontFamily = J.Mono, letterSpacing = 6.sp)
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            Stat("AGENTS", vm.employees.size)
            Stat("GOALS", vm.goals.size)
            Stat("AUTO", vm.automations.size)
        }
        Spacer(Modifier.height(10.dp))
        if (!online) {
            Text(
                vm.linkError ?: "No link. Swipe up, open LINK, and pair with your desktop or set a core URL.",
                color = J.Amber,
                fontSize = 12.sp,
                fontFamily = J.Mono,
                modifier = Modifier
                    .fillMaxWidth()
                    .holo(J.Amber)
                    .padding(12.dp)
            )
        } else if (lastReply != null) {
            Text(
                lastReply,
                color = J.Text,
                fontSize = 13.sp,
                maxLines = 4,
                modifier = Modifier.fillMaxWidth().holo().padding(12.dp)
            )
        } else {
            Text("Awaiting command.", color = J.Muted, fontSize = 12.sp, fontFamily = J.Mono, letterSpacing = 2.sp)
        }
    }
}
