package dev.jini.app.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.RadioButtonChecked
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import dev.jini.app.Item
import dev.jini.app.JiniViewModel
import dev.jini.app.LinkState
import dev.jini.app.Msg

private enum class Tab(val label: String, val icon: ImageVector) {
    Hud("HUD", Icons.Filled.RadioButtonChecked),
    Agents("Agents", Icons.Filled.Groups),
    Tasks("Tasks", Icons.Filled.Checklist),
    Visual("Visual", Icons.Filled.Hub),
    Settings("Settings", Icons.Filled.Settings)
}

@Composable
fun JiniApp(vm: JiniViewModel) {
    var tab by rememberSaveable { mutableStateOf(Tab.Hud) }
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(vm.notice) {
        vm.notice?.let {
            snack.showSnackbar(it)
            vm.clearNotice()
        }
    }
    Scaffold(
        containerColor = J.Bg,
        snackbarHost = { SnackbarHost(snack) },
        bottomBar = {
            NavigationBar(containerColor = J.Surface) {
                Tab.entries.forEach { t ->
                    NavigationBarItem(
                        selected = tab == t,
                        onClick = { tab = t },
                        icon = { Icon(t.icon, t.label) },
                        label = { Text(t.label, fontSize = 11.sp) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = J.Bg,
                            selectedTextColor = J.Cyan,
                            indicatorColor = J.Cyan,
                            unselectedIconColor = J.Muted,
                            unselectedTextColor = J.Muted
                        )
                    )
                }
            }
        }
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            when (tab) {
                Tab.Hud -> HudScreen(vm)
                Tab.Agents -> ListScreen("Agents", "No agents. Connect to a Jini core to see employees.", vm.employees, vm)
                Tab.Tasks -> TasksScreen(vm)
                Tab.Visual -> VisualScreen(vm)
                Tab.Settings -> SettingsScreen(vm)
            }
        }
    }
}

@Composable
private fun StatusPill(vm: JiniViewModel) {
    val (txt, col) = when (vm.link) {
        LinkState.Connected -> "LINKED" to J.Cyan
        LinkState.Connecting -> "CONNECTING" to J.Amber
        LinkState.Disconnected -> "OFFLINE" to J.Muted
    }
    Text(
        txt,
        color = col,
        fontSize = 11.sp,
        fontFamily = FontFamily.Monospace,
        letterSpacing = 2.sp,
        modifier = Modifier
            .border(BorderStroke(1.dp, col), RoundedCornerShape(50))
            .padding(horizontal = 10.dp, vertical = 3.dp)
    )
}

@Composable
private fun Header(title: String, vm: JiniViewModel) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(title.uppercase(), color = J.Cyan, fontSize = 16.sp, fontWeight = FontWeight.Bold, letterSpacing = 3.sp, fontFamily = FontFamily.Monospace)
        StatusPill(vm)
    }
}

@Composable
private fun HudScreen(vm: JiniViewModel) {
    val ctx = LocalContext.current
    var input by rememberSaveable { mutableStateOf("") }
    var listening by remember { mutableStateOf(false) }
    var speak by remember { mutableStateOf(vm.prefs.speak) }
    val voice = remember { Voice(ctx, { input = ""; vm.send(it) }, { listening = it }) }
    DisposableEffect(Unit) { onDispose { voice.shutdown() } }
    val permit = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) voice.listen() }
    val listState = rememberLazyListState()

    LaunchedEffect(vm.transcript.size) {
        if (vm.transcript.isNotEmpty()) listState.animateScrollToItem(vm.transcript.lastIndex)
        val last = vm.transcript.lastOrNull()
        if (speak && last != null && !last.fromUser) voice.speak(last.text)
    }

    Column(Modifier.fillMaxSize()) {
        Header("Jini", vm)
        Box(Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
            ArcReactor(active = vm.link == LinkState.Connected, busy = vm.busy || listening)
        }
        if (vm.link != LinkState.Connected) {
            Text(
                vm.linkError ?: "Not connected. Add your core or relay URL in Settings.",
                color = J.Muted,
                fontSize = 13.sp,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
            )
        }
        if (vm.transcript.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text("Say or type something.", color = J.Muted, fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                Modifier.weight(1f).fillMaxWidth(),
                state = listState,
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(vm.transcript) { Bubble(it) }
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(8.dp),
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
                placeholder = { Text("Command Jini", color = J.Muted) },
                singleLine = true,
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
private fun Bubble(m: Msg) {
    val col = if (m.fromUser) J.Amber else J.Cyan
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (m.fromUser) Arrangement.End else Arrangement.Start) {
        Text(
            m.text,
            color = J.Text,
            fontSize = 14.sp,
            modifier = Modifier
                .fillMaxWidth(0.86f)
                .background(J.Surface, RoundedCornerShape(10.dp))
                .border(1.dp, col.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                .padding(10.dp)
        )
    }
}

@Composable
private fun ItemCard(i: Item, onClick: (() -> Unit)? = null) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(J.Surface, RoundedCornerShape(10.dp))
            .border(1.dp, J.CyanDim.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
            .let { if (onClick != null) it.clickable(onClick = onClick) else it }
            .padding(12.dp)
    ) {
        Text(i.title, color = J.Text, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        if (i.detail.isNotBlank()) Text(i.detail, color = J.Muted, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
    }
}

@Composable
private fun ListScreen(title: String, empty: String, items: List<Item>, vm: JiniViewModel, onClick: ((Item) -> Unit)? = null) {
    Column(Modifier.fillMaxSize()) {
        Header(title, vm)
        if (items.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                Text(empty, color = J.Muted, fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                Modifier.weight(1f),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(items) { i -> ItemCard(i, onClick?.let { { it(i) } }) }
            }
        }
    }
}

@Composable
private fun SectionLabel(t: String) {
    Text(t.uppercase(), color = J.Amber, fontSize = 12.sp, letterSpacing = 2.sp, fontFamily = FontFamily.Monospace)
}

@Composable
private fun TasksScreen(vm: JiniViewModel) {
    Column(Modifier.fillMaxSize()) {
        Header("Tasks", vm)
        if (vm.goals.isEmpty() && vm.automations.isEmpty() && vm.audit.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                Text("No goals, automations or audit entries. Connect to a Jini core.", color = J.Muted, fontSize = 14.sp)
            }
        } else {
            LazyColumn(
                Modifier.weight(1f),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (vm.goals.isNotEmpty()) item { SectionLabel("Goals") }
                items(vm.goals) { ItemCard(it) }
                if (vm.automations.isNotEmpty()) item { SectionLabel("Automations") }
                items(vm.automations) { ItemCard(it) }
                if (vm.audit.isNotEmpty()) item { SectionLabel("Audit") }
                items(vm.audit) { ItemCard(it) }
            }
        }
    }
}

@Composable
private fun VisualScreen(vm: JiniViewModel) {
    val root = vm.mind
    Column(Modifier.fillMaxSize()) {
        Header("Visual", vm)
        if (root != null) {
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { vm.clearMind() }) { Text("Goals", color = J.Cyan) }
                Spacer(Modifier.width(12.dp))
                Text("Pinch to zoom, drag to pan", color = J.Muted, fontSize = 12.sp)
            }
            Box(Modifier.weight(1f).fillMaxWidth()) { MindMapView(root) }
        } else if (vm.goals.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                Text("No goals to map. Connect to a Jini core.", color = J.Muted, fontSize = 14.sp)
            }
        } else {
            Text("Pick a goal to map", color = J.Muted, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 16.dp))
            LazyColumn(
                Modifier.weight(1f),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(vm.goals) { g -> ItemCard(g) { vm.loadMind(g.id) } }
            }
        }
    }
}

@Composable
private fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = J.Cyan,
    unfocusedBorderColor = J.CyanDim,
    focusedTextColor = J.Text,
    unfocusedTextColor = J.Text,
    cursorColor = J.Cyan,
    focusedLabelColor = J.Cyan,
    unfocusedLabelColor = J.Muted
)

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit, secret: Boolean = false, hint: String? = null) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        placeholder = hint?.let { { Text(it, color = J.Muted) } },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        colors = fieldColors(),
        visualTransformation = if (secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None
    )
}

@Composable
private fun SettingsScreen(vm: JiniViewModel) {
    var core by rememberSaveable { mutableStateOf(vm.prefs.coreUrl) }
    var relay by rememberSaveable { mutableStateOf(vm.prefs.relayUrl) }
    var token by rememberSaveable { mutableStateOf(vm.prefs.token) }
    val p = vm.provider
    var kind by rememberSaveable(p?.kind) { mutableStateOf(p?.kind ?: "") }
    var base by rememberSaveable(p?.baseUrl) { mutableStateOf(p?.baseUrl ?: "") }
    var model by rememberSaveable(p?.model) { mutableStateOf(p?.model ?: "") }
    var key by rememberSaveable { mutableStateOf("") }
    val connected = vm.link == LinkState.Connected

    Column(Modifier.fillMaxSize()) {
        Header("Settings", vm)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            SectionLabel("Connection")
            Field("Core URL", core, { core = it }, hint = "ws://192.168.1.10:7777")
            Field("Relay URL (used if core is empty)", relay, { relay = it }, hint = "wss://relay.example.com")
            Field("Pairing token", token, { token = it }, secret = true)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = { vm.saveConnection(core, relay, token) },
                    colors = ButtonDefaults.buttonColors(containerColor = J.Cyan, contentColor = J.Bg)
                ) { Text("Save & connect") }
                OutlinedButton(onClick = { vm.disconnect() }) { Text("Disconnect", color = J.Amber) }
            }
            Spacer(Modifier.height(8.dp))
            SectionLabel("LLM provider")
            if (!connected) {
                Text("Connect to the core to read or change the provider.", color = J.Muted, fontSize = 13.sp)
            } else {
                if (p != null && p.apiKeyMasked.isNotBlank()) {
                    Text("Stored key: ${p.apiKeyMasked}", color = J.Muted, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                }
                Field("Kind", kind, { kind = it }, hint = "openai-compatible")
                Field("Base URL", base, { base = it }, hint = "https://api.openai.com/v1")
                Field("API key", key, { key = it }, secret = true)
                Field("Model", model, { model = it })
                Button(
                    onClick = { vm.saveProvider(kind, base, key, model); key = "" },
                    colors = ButtonDefaults.buttonColors(containerColor = J.Amber, contentColor = J.Bg)
                ) { Text("Save provider") }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
