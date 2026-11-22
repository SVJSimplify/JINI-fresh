package dev.jini.app.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import dev.jini.app.JiniViewModel
import dev.jini.app.LinkState
import dev.jini.app.Msg
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

enum class PanelTab(val label: String) {
    Log("LOG"),
    Tasks("TASKS"),
    Agents("AGENTS"),
    Mind("MAP"),
    Link("LINK")
}

private val HANDLE_H = 44.dp

@Composable
fun SwipePanel(
    vm: JiniViewModel,
    frac: Animatable<Float, AnimationVector1D>,
    reduced: Boolean,
    maxH: Dp,
    tab: PanelTab,
    onTab: (PanelTab) -> Unit,
    modifier: Modifier = Modifier
) {
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val panelH = maxH * 0.88f
    val travelPx = with(density) { (panelH - HANDLE_H).toPx() }

    fun settle(target: Float) {
        scope.launch {
            if (reduced) frac.snapTo(target) else frac.animateTo(target, spring(stiffness = Spring.StiffnessMediumLow))
        }
    }

    val open = frac.value > 0.5f
    Column(
        modifier
            .fillMaxWidth()
            .height(panelH)
            .offset { IntOffset(0, ((1f - frac.value) * travelPx).roundToInt()) }
            .background(J.Surface.copy(alpha = 0.97f))
            .holo()
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(HANDLE_H)
                .pointerInput(travelPx) {
                    detectVerticalDragGestures(
                        onDragEnd = { settle(if (frac.value > 0.3f) 1f else 0f) },
                        onDragCancel = { settle(if (frac.value > 0.5f) 1f else 0f) }
                    ) { change, dy ->
                        change.consume()
                        scope.launch { frac.snapTo((frac.value - dy / travelPx).coerceIn(0f, 1f)) }
                    }
                }
                .clickable(onClickLabel = if (open) "Close panels" else "Open panels") { settle(if (open) 0f else 1f) }
                .semantics { contentDescription = "Panels. Swipe up to open, swipe down to close." },
            contentAlignment = Alignment.Center
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.width(44.dp).height(3.dp).background(J.Cyan.copy(alpha = 0.7f), RoundedCornerShape(2.dp)))
                Spacer(Modifier.height(5.dp))
                Text(if (open) "SWIPE DOWN" else "SWIPE UP", color = J.Muted, fontSize = 10.sp, fontFamily = J.Mono, letterSpacing = 3.sp)
            }
        }
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            PanelTab.entries.forEach { t ->
                val sel = t == tab
                Text(
                    t.label,
                    color = if (sel) J.Bg else J.Cyan,
                    fontSize = 12.sp,
                    fontFamily = J.Mono,
                    letterSpacing = 2.sp,
                    modifier = Modifier
                        .background(if (sel) J.Cyan else J.Bg.copy(alpha = 0f), RoundedCornerShape(3.dp))
                        .border(1.dp, J.Cyan.copy(alpha = 0.6f), RoundedCornerShape(3.dp))
                        .clickable {
                            onTab(t)
                            if (!open) settle(1f)
                        }
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                )
            }
        }
        Spacer(Modifier.height(8.dp))
        if (frac.value > 0.02f) {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when (tab) {
                    PanelTab.Log -> LogPanel(vm.transcript)
                    PanelTab.Tasks -> TasksPanel(vm)
                    PanelTab.Agents -> EmptyOr("No agents. Link to a Jini core to see employees.", vm.employees.isEmpty()) {
                        LazyColumn(
                            Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(16.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) { items(vm.employees) { ItemCard(it) } }
                    }
                    PanelTab.Mind -> MapPanel(vm)
                    PanelTab.Link -> LinkPanel(vm)
                }
            }
        }
    }
}

@Composable
private fun EmptyOr(empty: String, isEmpty: Boolean, content: @Composable () -> Unit) {
    if (isEmpty) {
        Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Text(empty, color = J.Muted, fontSize = 14.sp, fontFamily = J.Mono)
        }
    } else {
        content()
    }
}

@Composable
private fun LogPanel(transcript: List<Msg>) {
    val listState = rememberLazyListState()
    LaunchedEffect(transcript.size) {
        if (transcript.isNotEmpty()) listState.scrollToItem(transcript.lastIndex)
    }
    EmptyOr("No transcript yet.", transcript.isEmpty()) {
        LazyColumn(
            Modifier.fillMaxSize(),
            state = listState,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) { items(transcript) { Bubble(it) } }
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
                .background(J.Surface2.copy(alpha = 0.6f), RoundedCornerShape(4.dp))
                .border(1.dp, col.copy(alpha = 0.6f), RoundedCornerShape(4.dp))
                .padding(10.dp)
        )
    }
}

@Composable
private fun TasksPanel(vm: JiniViewModel) {
    EmptyOr("No goals, automations or audit entries. Link to a Jini core.", vm.goals.isEmpty() && vm.automations.isEmpty() && vm.audit.isEmpty()) {
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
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

@Composable
private fun MapPanel(vm: JiniViewModel) {
    val root = vm.mind
    if (root != null) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { vm.clearMind() }) { Text("GOALS", color = J.Cyan, fontFamily = J.Mono) }
                Spacer(Modifier.width(12.dp))
                Text("Pinch to zoom, drag to pan", color = J.Muted, fontSize = 12.sp, fontFamily = J.Mono)
            }
            Box(Modifier.weight(1f).fillMaxWidth()) { MindMapView(root) }
        }
    } else {
        EmptyOr("No goals to map. Link to a Jini core.", vm.goals.isEmpty()) {
            Column(Modifier.fillMaxSize()) {
                Text("Pick a goal to map", color = J.Muted, fontSize = 13.sp, fontFamily = J.Mono, modifier = Modifier.padding(horizontal = 16.dp))
                LazyColumn(
                    Modifier.weight(1f),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) { items(vm.goals) { g -> ItemCard(g) { vm.loadMind(g.id) } } }
            }
        }
    }
}

@Composable
private fun LinkPanel(vm: JiniViewModel) {
    var core by rememberSaveable { mutableStateOf(vm.prefs.coreUrl) }
    var token by rememberSaveable { mutableStateOf(vm.prefs.token) }
    var paste by rememberSaveable { mutableStateOf("") }
    val p = vm.provider
    var kind by rememberSaveable(p?.kind) { mutableStateOf(p?.kind ?: "") }
    var base by rememberSaveable(p?.baseUrl) { mutableStateOf(p?.baseUrl ?: "") }
    var model by rememberSaveable(p?.model) { mutableStateOf(p?.model ?: "") }
    var key by rememberSaveable { mutableStateOf("") }
    val connected = vm.link == LinkState.Connected
    val rec = vm.pairing
    val scan = rememberLauncherForActivityResult(ScanContract()) { r -> r.contents?.let { vm.pairFromQr(it) } }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        SectionLabel("Desktop pairing")
        if (rec == null) {
            Text(
                "Open pairing on your desktop Jini, then scan the QR code. Works across networks through the relay; traffic is end-to-end encrypted.",
                color = J.Muted,
                fontSize = 13.sp
            )
            Button(
                onClick = {
                    scan.launch(
                        ScanOptions()
                            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                            .setPrompt("Scan the pairing QR shown on your desktop")
                            .setBeepEnabled(false)
                            .setOrientationLocked(false)
                    )
                },
                colors = ButtonDefaults.buttonColors(containerColor = J.Cyan, contentColor = J.Bg)
            ) { Text("SCAN QR", fontFamily = J.Mono, letterSpacing = 2.sp) }
            Field("Or paste pairing code", paste, { paste = it }, hint = "eyJ2IjoxLC4uLg")
            OutlinedButton(onClick = { if (vm.pairFromQr(paste)) paste = "" }, enabled = paste.isNotBlank()) {
                Text("PAIR", color = J.Cyan, fontFamily = J.Mono, letterSpacing = 2.sp)
            }
        } else {
            MonoRow("RELAY", rec.host)
            MonoRow("ROOM", rec.shortRoom)
            MonoRow("STATE", if (rec.code != null) "AWAITING DESKTOP" else "PAIRED")
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text("Connect through relay", color = J.Text, fontSize = 14.sp)
                Switch(
                    checked = vm.useRelay,
                    onCheckedChange = { vm.setUseRelay(it) },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = J.Bg,
                        checkedTrackColor = J.Cyan,
                        uncheckedThumbColor = J.Muted,
                        uncheckedTrackColor = J.Surface2
                    )
                )
            }
            OutlinedButton(onClick = { vm.unpair() }) { Text("UNPAIR", color = J.Amber, fontFamily = J.Mono, letterSpacing = 2.sp) }
            Text("Unpairing here does not revoke the device on the desktop; revoke it there as well.", color = J.Muted, fontSize = 12.sp)
        }
        Spacer(Modifier.height(6.dp))
        SectionLabel("Local network")
        Field("Core URL", core, { core = it }, hint = "ws://192.168.1.10:7777")
        Field("Pairing token", token, { token = it }, secret = true)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = { vm.saveConnection(core, token) },
                colors = ButtonDefaults.buttonColors(containerColor = J.Cyan, contentColor = J.Bg)
            ) { Text("SAVE & CONNECT", fontFamily = J.Mono, letterSpacing = 1.sp) }
            OutlinedButton(onClick = { vm.disconnect() }) { Text("DISCONNECT", color = J.Amber, fontFamily = J.Mono, letterSpacing = 1.sp) }
        }
        Spacer(Modifier.height(6.dp))
        SectionLabel("LLM provider")
        if (!connected) {
            Text("Link to the core to read or change the provider.", color = J.Muted, fontSize = 13.sp)
        } else {
            if (p != null && p.apiKeyMasked.isNotBlank()) {
                Text("Stored key: ${p.apiKeyMasked}", color = J.Muted, fontSize = 12.sp, fontFamily = J.Mono)
            }
            Field("Kind", kind, { kind = it }, hint = "openai-compatible")
            Field("Base URL", base, { base = it }, hint = "https://api.openai.com/v1")
            Field("API key", key, { key = it }, secret = true)
            Field("Model", model, { model = it })
            Button(
                onClick = { vm.saveProvider(kind, base, key, model); key = "" },
                colors = ButtonDefaults.buttonColors(containerColor = J.Amber, contentColor = J.Bg)
            ) { Text("SAVE PROVIDER", fontFamily = J.Mono, letterSpacing = 1.sp) }
        }
        Spacer(Modifier.height(24.dp))
    }
}
