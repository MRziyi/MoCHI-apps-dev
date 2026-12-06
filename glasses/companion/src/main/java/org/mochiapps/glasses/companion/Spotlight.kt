@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.ui.ExperimentalComposeUiApi::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
package org.mochiapps.glasses.companion

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.IntOffset
import kotlin.math.roundToInt
import androidx.compose.ui.unit.dp

private val auxiliary = setOf("guideTip")
private class Targets(val wanted: String) {
    var origin by mutableStateOf(Offset.Zero)
    val windows = mutableStateMapOf<String, Rect>()
    fun accepts(point: Offset) = windows.values.any { it.contains(point + origin) }
}
private val LocalTargets = staticCompositionLocalOf<Targets?> { null }

internal fun Modifier.tourVisible(visible: Boolean): Modifier =
    if (visible) this else focusProperties { canFocus = false }.clearAndSetSemantics { invisibleToUser() }

internal fun Modifier.coachTarget(id: String): Modifier = composed {
    val targets = LocalTargets.current ?: return@composed this
    if (id != targets.wanted && id !in auxiliary) return@composed this.tourVisible(false)
    val requester = remember { BringIntoViewRequester() }
    DisposableEffect(targets, id) { onDispose { targets.windows.remove(id) } }
    LaunchedEffect(targets, id) {
        if (id == targets.wanted) { withFrameNanos { }; requester.bringIntoView() }
    }
    bringIntoViewRequester(requester).onGloballyPositioned { targets.windows[id] = it.boundsInWindow() }
}

@Composable
internal fun TourInstruction(text: String, skip: () -> Unit,
                             repeat: (() -> Unit)? = null, skipStep: (() -> Unit)? = null) {
    val maximum = (LocalConfiguration.current.screenHeightDp * .32f).dp.coerceIn(82.dp, 240.dp)
    Surface(Modifier.fillMaxWidth().coachTarget("guideTip"), shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerHigh, contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(2.dp, MaterialTheme.colorScheme.primary), shadowElevation = 6.dp) {
        val scroll = rememberScrollState()
        LaunchedEffect(text) { scroll.scrollTo(0) }
        Column(Modifier.heightIn(max = maximum)) {
            Column(Modifier.weight(1f, fill = false).verticalScroll(scroll).padding(start = 16.dp, end = 16.dp, top = 12.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(MochiIcons.School, null, Modifier.padding(top = 2.dp).size(22.dp), tint = MaterialTheme.colorScheme.primary)
                Text(text, Modifier.semantics { liveRegion = LiveRegionMode.Polite; traversalIndex = -1f },
                    style = MaterialTheme.typography.titleMedium)
                }
            }
            Row(Modifier.align(androidx.compose.ui.Alignment.End).padding(end = 8.dp, bottom = 4.dp)) {
                if (repeat != null) TextButton(onClick = repeat) { Text("Repeat") }
                if (skipStep != null) TextButton(onClick = skipStep) { Text("Skip step") }
                TextButton(onClick = skip) { Text("Leave practice") }
            }
        }
    }
}

/** The actual target, instructions and escape control remain both visible and interactive. */
@Composable
internal fun SpotlightHost(enabled: Boolean, target: String, instruction: @Composable () -> Unit, content: @Composable () -> Unit) {
    val targets = remember(enabled, target) { if (enabled) Targets(target) else null }
    CompositionLocalProvider(LocalTargets provides targets) {
        BoxWithConstraints(Modifier.fillMaxSize().semantics { isTraversalGroup = true }.onGloballyPositioned {
            targets?.origin = it.positionInWindow()
        }.then(if (targets == null) Modifier else Modifier.pointerInput(targets) {
            awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                if (!targets.accepts(down.position)) {
                    down.consume()
                    do {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        event.changes.forEach { it.consume() }
                    } while (event.changes.any { it.pressed })
                }
            }
        })) {
            content()
            val ring = MaterialTheme.colorScheme.primary
            val shadeColor = Color(0xff000c18)
            if (targets != null) Canvas(Modifier.matchParentSize().clearAndSetSemantics {}) {
                val screen = Rect(Offset.Zero, size)
                var shade = Path().apply { addRect(screen) }
                val radius = CornerRadius(12.dp.toPx())
                var focused: Rect? = null
                for ((id, window) in targets.windows) {
                    val rect = window.translate(-targets.origin)
                    if (rect.isEmpty) continue
                    val hole = rect.inflate(if (id == target) 3.dp.toPx() else 0f).intersect(screen)
                    if (hole.isEmpty) continue
                    val shape = Path().apply { addRoundRect(RoundRect(hole, radius)) }
                    shade = Path.combine(PathOperation.Difference, shade, shape)
                    if (id == target) focused = hole
                }
                drawPath(shade, shadeColor.copy(alpha = .74f))
                focused?.let {
                    drawRoundRect(Color.White, it.topLeft, it.size, radius, style = Stroke(6.dp.toPx()))
                    drawRoundRect(ring, it.topLeft, it.size, radius, style = Stroke(3.dp.toPx()))
                }
            }
            if (targets != null) {
                val density = LocalDensity.current
                val margin = with(density) { 12.dp.roundToPx() }
                val top = WindowInsets.statusBars.getTop(density) + margin
                val bottom = constraints.maxHeight - WindowInsets.navigationBars.getBottom(density) - margin
                val footer = with(density) { 80.dp.roundToPx() }
                val width = minOf(420.dp, maxWidth - 24.dp)
                var height by remember { mutableIntStateOf(0) }
                Box(Modifier.align(androidx.compose.ui.Alignment.TopCenter).width(width).offset {
                    val focus = targets.windows[target]?.translate(-targets.origin)
                    val y = when {
                        focus == null -> bottom - footer - height
                        focus.bottom + margin + height <= bottom -> focus.bottom.roundToInt() + margin
                        else -> focus.top.roundToInt() - margin - height
                    }
                    IntOffset(0, y.coerceIn(top, (bottom - height).coerceAtLeast(top)))
                }.onSizeChanged { height = it.height }) { instruction() }
            }
        }
    }
}
