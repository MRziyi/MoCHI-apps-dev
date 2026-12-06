@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package org.mochiapps.glasses.companion

import android.content.SharedPreferences
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/*
 * The phone app's look: the Illinois palette (navy, Illinois orange), dark or light
 * following the system unless chosen in Settings, Appearance, with an optional high-contrast mode.
 * The glasses keep their own monochrome display.
 */

internal enum class Appearance(val label: String) { System("Same as system"), Light("Light"), Dark("Dark") }

/** The appearance chosen in Settings; read once from preferences and kept in sync with them. */
internal object Look {
    var appearance by mutableStateOf(Appearance.System)
        private set
    var highContrast by mutableStateOf(false)
        private set
    private var prefs: SharedPreferences? = null

    fun load(preferences: SharedPreferences) {
        if (prefs === preferences) return
        prefs = preferences
        appearance = runCatching { Appearance.valueOf(preferences.getString("appearance", null) ?: "System") }
            .getOrDefault(Appearance.System)
        highContrast = preferences.getBoolean("high_contrast", false)
    }
    fun choose(value: Appearance) { appearance = value; prefs?.edit()?.putString("appearance", value.name)?.apply() }
    fun contrast(value: Boolean) { highContrast = value; prefs?.edit()?.putBoolean("high_contrast", value)?.apply() }
}

/** Roles Material's scheme has no slot for. */
@Immutable
internal data class MochiColors(
    val link: Color,
    /** Warnings and attention, such as overlapping sessions. */
    val gold: Color,
    val goldContainer: Color,
    val onGoldContainer: Color,
    /** Saved and confirmed states. */
    val saved: Color,
    val guideBubble: Color,
    val highContrast: Boolean,
    val dark: Boolean,
)

internal val LocalMochi = staticCompositionLocalOf {
    MochiColors(Color(0xff00628f), Color(0xff8a5a00), Color(0xfffff1d0), Color(0xff4a3000), Color(0xff0a655c),
        Color(0xfff2f4f8), highContrast = false, dark = false)
}
internal val MaterialTheme.mochi: MochiColors @Composable @ReadOnlyComposable get() = LocalMochi.current

private object Navy {
    const val Background = 0xff001830
    const val Panel = 0xff13294b
    const val Raised = 0xff1d3b6b
    const val Text = 0xffeef6ff
    const val Muted = 0xff9fb3ce
    const val Orange = 0xffff5f05
    const val Link = 0xff00a3e0
    const val Gold = 0xfffcb316
    const val Saved = 0xff3dcdc0
}

private fun darkScheme(high: Boolean): ColorScheme {
    val bg = Color(if (high) 0xff000000 else Navy.Background)
    val panel = Color(if (high) 0xff0d0d0d else Navy.Panel)
    val raised = Color(if (high) 0xff1f1f1f else Navy.Raised)
    val text = Color(if (high) 0xffffffff else Navy.Text)
    val muted = Color(if (high) 0xffe8e8e8 else Navy.Muted)
    return darkColorScheme(
        primary = Color(Navy.Orange), onPrimary = Color(if (high) 0xff000000 else Navy.Background),
        primaryContainer = Color(if (high) 0xff4d1f00 else 0xff5a2a0c), onPrimaryContainer = Color(0xffffdcc8),
        inversePrimary = Color(0xffb34200),
        secondary = Color(Navy.Link), onSecondary = Color(Navy.Background),
        secondaryContainer = raised, onSecondaryContainer = text,
        tertiary = Color(Navy.Gold), onTertiary = Color(Navy.Background),
        tertiaryContainer = Color(0xff3b2f0c), onTertiaryContainer = Color(0xffffe2a3),
        background = bg, onBackground = text,
        surface = bg, onSurface = text, surfaceVariant = raised, onSurfaceVariant = muted,
        surfaceTint = Color.Transparent,
        surfaceDim = bg, surfaceBright = raised,
        surfaceContainerLowest = bg, surfaceContainerLow = Color(if (high) 0xff080808 else 0xff0a2140),
        surfaceContainer = panel, surfaceContainerHigh = raised,
        surfaceContainerHighest = Color(if (high) 0xff2a2a2a else 0xff264878),
        inverseSurface = text, inverseOnSurface = bg,
        outline = Color(if (high) 0xffffffff else 0xff6a7f9e),
        outlineVariant = Color(if (high) 0xffbdbdbd else 0xff26406a),
        error = Color(0xffffb4ab), onError = Color(0xff690005),
        errorContainer = Color(0xff93000a), onErrorContainer = Color(0xffffdad6),
        scrim = Color.Black,
    )
}

private fun lightScheme(high: Boolean): ColorScheme {
    val text = Color(if (high) 0xff000000 else 0xff13294b)
    return lightColorScheme(
        primary = Color(if (high) 0xff8f3500 else 0xffb34200), onPrimary = Color.White,
        primaryContainer = Color(0xffffe3d3), onPrimaryContainer = Color(0xff4f1b00),
        inversePrimary = Color(Navy.Orange),
        secondary = Color(0xff00628f), onSecondary = Color.White,
        secondaryContainer = Color(0xffffe3d3), onSecondaryContainer = Color(0xff4f1b00),
        tertiary = Color(0xff8a5a00), onTertiary = Color.White,
        tertiaryContainer = Color(0xfffff1d0), onTertiaryContainer = Color(0xff4a3000),
        background = Color.White, onBackground = text,
        surface = Color.White, onSurface = text,
        surfaceVariant = Color(if (high) 0xffffffff else 0xffe9edf3),
        onSurfaceVariant = Color(if (high) 0xff1a1a1a else 0xff4a5b73),
        surfaceTint = Color.Transparent,
        surfaceDim = Color(0xffe9edf3), surfaceBright = Color.White,
        surfaceContainerLowest = Color.White, surfaceContainerLow = Color(if (high) 0xffffffff else 0xfff7f8fa),
        surfaceContainer = Color(if (high) 0xffffffff else 0xfff2f4f8),
        surfaceContainerHigh = Color(if (high) 0xffffffff else 0xffe9edf3),
        surfaceContainerHighest = Color(if (high) 0xfff2f2f2 else 0xffdfe4ec),
        inverseSurface = Color(0xff13294b), inverseOnSurface = Color(0xffeef6ff),
        outline = Color(if (high) 0xff000000 else 0xff8391a6),
        outlineVariant = Color(if (high) 0xff000000 else 0xffdbe1e9),
        error = Color(0xffb3261e), onError = Color.White,
        errorContainer = Color(0xfff9dedc), onErrorContainer = Color(0xff410e0b),
        scrim = Color.Black,
    )
}

private fun extras(dark: Boolean, high: Boolean) = if (dark) MochiColors(
    link = Color(Navy.Link), gold = Color(Navy.Gold), goldContainer = Color(0xff3b2f0c), onGoldContainer = Color(0xffffe2a3),
    saved = Color(Navy.Saved), guideBubble = Color(if (high) 0xff1f1f1f else Navy.Panel), highContrast = high, dark = true,
) else MochiColors(
    link = Color(0xff00628f), gold = Color(0xff8a5a00), goldContainer = Color(0xfffff1d0), onGoldContainer = Color(0xff4a3000),
    saved = Color(0xff0a655c), guideBubble = Color(if (high) 0xffffffff else 0xfff2f4f8), highContrast = high, dark = false,
)

private val base = Typography()
private val type = base.copy(
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.25).sp),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.SemiBold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    titleSmall = base.titleSmall.copy(fontWeight = FontWeight.SemiBold),
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold),
)

private val shapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp), small = RoundedCornerShape(10.dp), medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(20.dp), extraLarge = RoundedCornerShape(28.dp),
)

internal val Look.dark: Boolean @Composable get() = when (appearance) {
    Appearance.System -> isSystemInDarkTheme(); Appearance.Light -> false; Appearance.Dark -> true
}

@Composable
internal fun CompanionTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    remember(context) { Look.load(context.getSharedPreferences("companion", android.content.Context.MODE_PRIVATE)) }
    val dark = Look.dark
    val high = Look.highContrast
    val activity = context as? ComponentActivity
    if (activity != null) LaunchedEffect(dark) {
        val bars = if (dark) SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
            else SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
        activity.enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
    }
    CompositionLocalProvider(LocalMochi provides extras(dark, high)) {
        MaterialTheme(colorScheme = if (dark) darkScheme(high) else lightScheme(high), typography = type, shapes = shapes, content = content)
    }
}

// ---------------------------------------------------------------------------------------------
// Shared building blocks: an inset grouped list (section label, rounded panel, rows with a leading
// icon), plus banners, empty states and buttons. Every row is at least 56 dp tall and announces its
// role and state to TalkBack.

internal val RowHeight = 56.dp
internal val PagePadding = 16.dp

@Composable
internal fun SectionLabel(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(modifier.fillMaxWidth().padding(start = 4.dp, top = 4.dp).heightIn(min = 24.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        trailing?.invoke()
    }
}

@Composable
internal fun panelBorder(): BorderStroke? =
    if (MaterialTheme.mochi.highContrast) BorderStroke(1.dp, MaterialTheme.colorScheme.outline) else null

/** A titled, rounded panel of rows. Free content inside it should use [PanelText] or [PanelContent]. */
@Composable
internal fun ListGroup(title: String? = null, modifier: Modifier = Modifier, footer: String? = null,
                       trailing: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (title != null) SectionLabel(title, trailing = trailing)
        Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer,
            border = panelBorder()) {
            Column(Modifier.padding(vertical = 4.dp), content = content)
        }
        if (footer != null) Text(footer, Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun PanelContent(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)

@Composable
internal fun PanelText(text: String, modifier: Modifier = Modifier, muted: Boolean = true, style: TextStyle = MaterialTheme.typography.bodyMedium) =
    Text(text, modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), style = style,
        color = if (muted) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)

@Composable
internal fun RowIcon(icon: ImageVector, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, size: Dp = 24.dp) =
    Icon(icon, null, Modifier.size(size), tint = tint)

/** A list row: optional leading icon, title, supporting text and a trailing slot; a chevron when it opens a page. */
@Composable
internal fun ListRow(
    title: String, modifier: Modifier = Modifier, subtitle: String? = null, icon: ImageVector? = null,
    iconTint: Color = MaterialTheme.colorScheme.onSurfaceVariant, enabled: Boolean = true, chevron: Boolean = false,
    subtitleLines: Int = 3, titleStyle: TextStyle = MaterialTheme.typography.bodyLarge, titleColor: Color = Color.Unspecified,
    leading: (@Composable () -> Unit)? = null, trailing: (@Composable () -> Unit)? = null, onClick: (() -> Unit)? = null,
) {
    val alpha = if (enabled) 1f else 0.45f
    val clickable = if (onClick != null) Modifier.clickableRow(enabled, onClick) else Modifier
    Row(modifier.fillMaxWidth().then(clickable).heightIn(min = RowHeight).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        if (leading != null) Box(Modifier.alphaIf(alpha)) { leading() }
        else if (icon != null) Box(Modifier.alphaIf(alpha)) { RowIcon(icon, iconTint) }
        Column(Modifier.weight(1f).alphaIf(alpha), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = titleStyle, color = if (titleColor == Color.Unspecified) MaterialTheme.colorScheme.onSurface else titleColor)
            if (!subtitle.isNullOrBlank()) Text(subtitle, style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = subtitleLines, overflow = TextOverflow.Ellipsis)
        }
        trailing?.invoke()
        if (chevron) Icon(MochiIcons.ChevronRight, null, Modifier.size(20.dp).alphaIf(alpha), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun Modifier.alphaIf(alpha: Float) = if (alpha < 1f) alpha(alpha) else this

@Composable
private fun Modifier.clickableRow(enabled: Boolean, onClick: () -> Unit): Modifier {
    val view = androidx.compose.ui.platform.LocalView.current
    return clickable(enabled = enabled, role = Role.Button) {
        view.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY); onClick()
    }
}

@Composable
internal fun SwitchRow(title: String, subtitle: String? = null, checked: Boolean, icon: ImageVector? = null,
                       enabled: Boolean = true, modifier: Modifier = Modifier, change: (Boolean) -> Unit) {
    ListRow(title, modifier.toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = change),
        subtitle = subtitle, icon = icon, enabled = enabled, subtitleLines = Int.MAX_VALUE,
        trailing = { Switch(checked = checked, onCheckedChange = null, enabled = enabled) })
}

@Composable
internal fun RadioRow(title: String, selected: Boolean, subtitle: String? = null, enabled: Boolean = true, onClick: () -> Unit) {
    ListRow(title, Modifier.selectable(selected, enabled = enabled, role = Role.RadioButton, onClick = onClick),
        subtitle = subtitle, enabled = enabled, subtitleLines = Int.MAX_VALUE,
        leading = { RadioButton(selected = selected, onClick = null, enabled = enabled) })
}

/** A row that starts something on the glasses or phone, with its live state ("Working", "On"). */
@Composable
internal fun ActionRow(label: String, state: String, icon: ImageVector, modifier: Modifier = Modifier,
                       enabled: Boolean = true, subtitle: String? = null, onClick: () -> Unit) {
    val active = state.isNotEmpty()
    ListRow(label, modifier.semantics {
        if (active) { stateDescription = state; liveRegion = LiveRegionMode.Polite }
    }, subtitle = subtitle, icon = icon, iconTint = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        enabled = enabled, onClick = onClick, trailing = { StateBadge(state) })
}

@Composable
internal fun StateBadge(state: String) {
    if (state.isEmpty()) return
    val colors = MaterialTheme.colorScheme
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.clearAndSetSemantics {}) {
        if (state in setOf("Working", "Transcribing", "Saving", "Opening mic", "Listening"))
            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.primary)
        Text(state, style = MaterialTheme.typography.labelLarge, color = colors.primary)
    }
}

internal enum class Tone { Info, Warning, Error, Success }

/** A tinted note inside a page: a warning about overlapping sessions, a missing key, a done state. */
@Composable
internal fun Banner(text: String, modifier: Modifier = Modifier, tone: Tone = Tone.Info, title: String? = null,
                    action: Pair<String, () -> Unit>? = null) {
    val colors = MaterialTheme.colorScheme
    val mochi = MaterialTheme.mochi
    val (container, ink, icon) = when (tone) {
        Tone.Info -> Triple(colors.surfaceContainerHigh, colors.onSurface, MochiIcons.Info)
        Tone.Warning -> Triple(mochi.goldContainer, mochi.onGoldContainer, MochiIcons.WarningAmber)
        Tone.Error -> Triple(colors.errorContainer, colors.onErrorContainer, MochiIcons.WarningAmber)
        Tone.Success -> Triple(colors.surfaceContainerHigh, colors.onSurface, MochiIcons.CheckCircle)
    }
    val accent = when (tone) { Tone.Warning -> mochi.gold; Tone.Success -> mochi.saved; Tone.Error -> colors.error; Tone.Info -> colors.onSurfaceVariant }
    Surface(modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium, color = container, contentColor = ink, border = panelBorder()) {
        Row(Modifier.padding(start = 14.dp, end = 8.dp, top = 12.dp, bottom = if (action == null) 12.dp else 4.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(icon, null, Modifier.size(20.dp), tint = if (mochi.highContrast) ink else accent)
            Column(Modifier.weight(1f).padding(end = 6.dp)) {
                if (title != null) Text(title, style = MaterialTheme.typography.titleSmall)
                Text(text, style = MaterialTheme.typography.bodyMedium)
                if (action != null) TextButton(onClick = action.second, modifier = Modifier.offset(x = (-12).dp)) {
                    Text(action.first, color = if (mochi.highContrast) ink else if (tone == Tone.Warning) ink else colors.primary)
                }
            }
        }
    }
}

/** A centered empty state: an icon, a line, a hint and up to two actions. */
@Composable
internal fun EmptyState(icon: ImageVector, title: String, text: String, modifier: Modifier = Modifier,
                        primary: Pair<String, () -> Unit>? = null, secondary: Pair<String, () -> Unit>? = null, enabled: Boolean = true) {
    Surface(modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer, border = panelBorder()) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
                Icon(icon, null, Modifier.padding(12.dp).size(28.dp), tint = MaterialTheme.colorScheme.primary)
            }
            Text(title, style = MaterialTheme.typography.titleMedium, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            if (primary != null || secondary != null) Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                secondary?.let { (label, go) -> OutlinedButton(onClick = go, enabled = enabled) { Text(label) } }
                primary?.let { (label, go) -> Button(onClick = go, enabled = enabled) { Text(label) } }
            }
        }
    }
}

@Composable
internal fun PrimaryButton(label: String, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth().heightIn(min = 52.dp)) {
        if (icon != null) { Icon(icon, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp)) }
        Text(label)
    }
}

@Composable
internal fun TonalButton(label: String, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, onClick: () -> Unit) {
    FilledTonalButton(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth().heightIn(min = 52.dp)) {
        if (icon != null) { Icon(icon, null, Modifier.size(20.dp)); Spacer(Modifier.width(8.dp)) }
        Text(label)
    }
}

/** A small tag: a session's topic, an award. */
@Composable
internal fun Tag(label: String, tone: Tone = Tone.Info) {
    val colors = MaterialTheme.colorScheme
    val (bg, ink) = when (tone) {
        Tone.Warning -> MaterialTheme.mochi.goldContainer to MaterialTheme.mochi.onGoldContainer
        else -> colors.surfaceContainerHigh to colors.onSurfaceVariant
    }
    Text(label, Modifier.clip(RoundedCornerShape(6.dp)).background(bg).padding(horizontal = 8.dp, vertical = 3.dp),
        color = ink, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/** The MoCHI mark, for the welcome screen and About. */
@Composable
internal fun MochiMark(modifier: Modifier = Modifier) =
    Image(painterResource(R.drawable.mochi_mark), null, modifier)

/** Shape for one item of a list drawn as a single panel across lazy items. */
internal fun panelItemShape(index: Int, count: Int, radius: Dp = 20.dp): Shape {
    val top = if (index == 0) radius else 4.dp
    val bottom = if (index == count - 1) radius else 4.dp
    return RoundedCornerShape(top, top, bottom, bottom)
}
