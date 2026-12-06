package org.mochiapps.glasses.shared

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Layout
import android.text.StaticLayout
import android.view.MotionEvent
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ImageView
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/** Shared by the overlay and the foreground capture screen on the monochrome display. */
internal class HudCardView(context: Context, private val onPhone: Boolean = false) : LinearLayout(context) {
    enum class Symbol { CAMERA, MICROPHONE, GUIDE, SCAN, CHECK, QUESTION, CALENDAR, PERSON;
        companion object { fun named(name:String):Symbol? = entries.firstOrNull { it.name.equals(name,ignoreCase=true) } }
    }
    enum class Gesture(val description:String) {
        FORWARD("Swipe forward with two fingers"), BACK("Swipe backward with two fingers"),
        HOLD("Hold with two fingers"), TAP("Tap with two fingers"),
        PRESS("Long press"), LEFT("Swipe left"), RIGHT("Swipe right"), DOUBLE_TAP("Double-tap")
    }

    data class GestureHint(val gesture:Gesture,val label:String)

    private val ink = if (onPhone) 0xffeef6ff.toInt() else INK
    private val symbol = Glyph(context, if (onPhone) 0xffff7a2e.toInt() else INK)
    private val thumbnail = if (onPhone) ImageView(context).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        visibility = GONE
    } else null
    private val viewport = if (onPhone) object : ScrollView(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val cap = minOf(dp(320), (resources.displayMetrics.heightPixels * .36f).toInt())
            val limit = if (MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.UNSPECIFIED) cap
                else minOf(cap, MeasureSpec.getSize(heightMeasureSpec))
            super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(limit, MeasureSpec.AT_MOST))
        }
    } else null
    private val captureBorder=GradientDrawable().apply {
        cornerRadius=dp(12).toFloat()
        setColor(android.graphics.Color.TRANSPARENT)
        setStroke(dp(1),0x8050ff50.toInt())
    }

    /** Optical black is unlit. Composite just the emitted HUD graphics over the camera image. */
    fun drawForCapture(canvas:Canvas) {
        captureBorder.setBounds(0,0,width,height)
        captureBorder.draw(canvas)
        dispatchDraw(canvas)
    }

    fun onPhoneScroll(listener:(Int)->Unit) {
        viewport?.setOnScrollChangeListener { _,_,y,_,_ -> listener(y) }
    }
    fun restorePhoneScroll(y:Int) { viewport?.scrollTo(0,y) }
    var phoneTouch: ((MotionEvent) -> Boolean)? = null
    override fun dispatchTouchEvent(event: MotionEvent): Boolean =
        phoneTouch?.invoke(event) ?: super.dispatchTouchEvent(event)

    fun scrollTouch(event: MotionEvent, cancel: Boolean = false) {
        val scroll = viewport ?: return
        if (scroll.visibility != VISIBLE) return
        val local = MotionEvent.obtain(event)
        val copy = scroll.parent as View
        local.offsetLocation(-(copy.left + scroll.left).toFloat(), -(copy.top + scroll.top).toFloat())
        if (cancel) local.action = MotionEvent.ACTION_CANCEL
        try { scroll.onTouchEvent(local) } finally { local.recycle() }
    }
    fun showThumbnail(image: Bitmap?) {
        thumbnail?.apply {
            setImageBitmap(image)
            visibility = if (image == null) GONE else VISIBLE
            symbol.visibility = if (image == null) VISIBLE else GONE
        }
    }
    private val title = TextView(context)
    private val body = TextView(context)
    private val footer = TextView(context)
    private val gestureRow = LinearLayout(context)
    private val waveform = Waveform(context, ink)
    private val wordmark = TextView(context).apply {
        text = "MoCHI"; textSize = 11f; setTextColor(ink); alpha = .62f; setSingleLine(true)
        setPadding(dp(5), 0, 0, 0)
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val listeningRow = LinearLayout(context).apply {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(4), 0, 0, 0)
        visibility = GONE
        contentDescription = "Microphone open. Speak at any time."
    }
    private var gestureLabelsWidth = 0
    private var displayedGestures=emptyList<GestureHint>()
    private var message = ""
    private var hint = ""
    private var measuredBodyWidth = 0
    private var pages = listOf("")
    private var page = 0
    private var needsPagination = true

    init {
        orientation = HORIZONTAL
        gravity = Gravity.TOP
        setPadding(dp(12), dp(10), dp(12), dp(10))
        background = GradientDrawable().apply {
            cornerRadius = dp(if (onPhone) 18 else 12).toFloat()
            setColor(if (onPhone) 0xf213294b.toInt() else 0xe6000000.toInt())
            setStroke(dp(1), if (onPhone) 0x4d9fb3ce else 0x8050ff50.toInt())
        }
        addView(symbol, LayoutParams(dp(20), dp(20)).apply { marginEnd = dp(9) })
        thumbnail?.let { addView(it, LayoutParams(dp(48),dp(54)).apply { marginEnd=dp(9) }) }
        val copy = LinearLayout(context).apply {
            orientation = VERTICAL
            if (onPhone) importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
        addView(copy, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
        title.apply { textSize = if (onPhone) 16f else 14f; setTextColor(ink); setTypeface(typeface, Typeface.BOLD) }
        body.apply {
            textSize = if (onPhone) 14f else 11f; breakStrategy = Layout.BREAK_STRATEGY_SIMPLE; hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
            setPadding(0, dp(3), 0, 0); setTextColor(ink)
        }
        footer.apply {
            textSize = if (onPhone) 13f else 11f
            setTextColor(ink)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(6), 0, 0)
            visibility = GONE
        }
        gestureRow.apply {
            orientation=HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(4),0,0,0)
            visibility=GONE
        }
        val header = LinearLayout(context).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(title, LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
            addView(gestureRow)
            addView(listeningRow)
        }
        listeningRow.addView(waveform, LayoutParams(dp(18), dp(12)))
        listeningRow.addView(wordmark)
        copy.addView(header)
        if (viewport == null) copy.addView(body) else {
            viewport.addView(body)
            viewport.isVerticalFadingEdgeEnabled = true
            viewport.setFadingEdgeLength(dp(8))
            viewport.isVerticalScrollBarEnabled = true
            copy.addView(viewport)
        }
        copy.addView(footer)
    }

    /** Microphone level, 0..1, drawn as the live waveform in the header while [display] says listening. */
    fun level(value: Float) = waveform.push(value)

    fun display(label: String, message: String = "", icon: Symbol = Symbol.GUIDE, tip: String = "",
                gestures: List<GestureHint> = emptyList(), listening: Boolean = false) {
        val showWave = listening && gestures.isEmpty()
        listeningRow.visibility = if (showWave) VISIBLE else GONE
        if (!showWave) waveform.reset()
        title.visibility = if (label.isEmpty()) GONE else VISIBLE
        val sameTitle = title.text.toString()==label
        if (!sameTitle) title.text = label
        if (this.message!=message || !sameTitle) {
            if (!sameTitle || !message.startsWith(this.message) && !this.message.startsWith(message)) page=0
            if (viewport != null) {
                if (!sameTitle || !message.startsWith(this.message)) viewport.scrollTo(0,0)
                body.text = message
                viewport.visibility = if (message.isBlank()) GONE else VISIBLE
            }
            this.message=message
            needsPagination=true
            requestLayout()
        }
        hint=tip
        displayGestures(gestures)
        if (onPhone) {
            if (footer.text.toString()!=tip) footer.text=tip
            footer.visibility=if(tip.isBlank()) GONE else VISIBLE
        } else if (!needsPagination) renderPage()
        symbol.kind = icon
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val available = (MeasureSpec.getSize(widthMeasureSpec)-paddingLeft-paddingRight-dp(if (thumbnail?.visibility==VISIBLE) 57 else 29)).coerceAtLeast(1)
        if (gestureRow.childCount>0) {
            val labelsFit = title.paint.measureText(title.text.toString()) + gestureLabelsWidth <= available
            for (i in 0 until gestureRow.childCount) {
                val item = gestureRow.getChildAt(i) as LinearLayout
                item.getChildAt(1).visibility = if (labelsFit) VISIBLE else GONE
            }
        }
        if (!onPhone && (needsPagination || measuredBodyWidth!=available)) {
            measuredBodyWidth=available
            needsPagination=false
            val layout=StaticLayout.Builder.obtain(message,0,message.length,body.paint,available)
                .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE).setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE)
                .build()
            val linesPerPage = 7
            pages=(0 until layout.lineCount step linesPerPage).map { line ->
                message.substring(layout.getLineStart(line),layout.getLineEnd(minOf(line+linesPerPage-1,layout.lineCount-1))).trimEnd()
            }.ifEmpty { listOf("") }
            page=page.coerceIn(pages.indices)
            renderPage()
        }
        super.onMeasure(widthMeasureSpec,heightMeasureSpec)
    }

    val hasNextPage get() = viewport?.canScrollVertically(1) ?: (page<pages.lastIndex)
    val hasPreviousPage get() = viewport?.canScrollVertically(-1) ?: (page>0)

    fun pageBy(direction:Int) {
        viewport?.let { it.smoothScrollBy(0,direction * it.height * 4 / 5);return }
        val next=(page+direction).coerceIn(pages.indices)
        if (page!=next) {
            page=next
            renderPage()
        }
    }

    private fun renderPage() {
        val visible=pages[page]
        if (body.text.toString()!=visible) body.text=visible
        body.visibility=if(visible.isBlank()) GONE else VISIBLE
        val tip=if(pages.size>1) listOf("${page+1} / ${pages.size}",hint).filter(String::isNotEmpty).joinToString(" · ") else hint
        if (footer.text.toString()!=tip) footer.text=tip
        footer.visibility=if(tip.isEmpty()) GONE else VISIBLE
    }

    private fun displayGestures(gestures:List<GestureHint>) {
        if(displayedGestures==gestures) return
        displayedGestures=gestures
        gestureRow.removeAllViews()
        gestureRow.visibility=if(gestures.isEmpty()) GONE else VISIBLE
        for((gesture,label) in gestures) {
            val item=LinearLayout(context).apply {
                orientation=HORIZONTAL
                gravity=Gravity.CENTER_VERTICAL
                importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_YES
                contentDescription="${gesture.description} to ${label.lowercase()}"
            }
            item.addView(GestureGlyph(context,ink,gesture),LayoutParams(dp(16),dp(12)))
            item.addView(TextView(context).apply {
                text=label
                textSize=11f
                setTextColor(ink)
                setSingleLine(true)
                importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_NO
            },LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT).apply { marginStart=dp(4) })
            gestureRow.addView(item,LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT).apply { marginStart=if (gestureRow.childCount==0) 0 else dp(8) })
        }
        gestureRow.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
        gestureLabelsWidth = gestureRow.measuredWidth
    }

    /** Four rounded bars that follow the voice: dots when quiet, taller while the wearer speaks. */
    private class Waveform(context: Context, ink: Int) : View(context) {
        private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink; style = Paint.Style.FILL }
        private val heights = FloatArray(4)
        private val drawn = FloatArray(4)
        private val shape = floatArrayOf(.78f, 1f, .7f, .52f)
        private var tick = 0
        init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }
        fun reset() { heights.fill(0f); tick = 0; invalidate() }
        fun push(level: Float) {
            // Each bar takes a share of the level with its own lag, so the bars ripple rather than move together.
            tick++
            val v = level.coerceIn(0f, 1f)
            var moved = false
            for (i in heights.indices) {
                val wobble = if (v > .05f) (((tick + i * 3) % 5) - 2) * .07f else 0f
                val target = (v * shape[(i + tick / 3) % 4] + wobble).coerceIn(0f, 1f)
                heights[i] += (target - heights[i]) * (if (target > heights[i]) .7f else .35f)
                // Under a pixel of change is invisible: while the wearer is quiet the bars rest and nothing redraws.
                if (kotlin.math.abs(heights[i] - drawn[i]) * height >= 1f) moved = true
            }
            if (moved) invalidate()
        }
        override fun onDraw(canvas: Canvas) {
            val w = width / 4f
            val bar = w * .56f
            heights.copyInto(drawn)
            for (i in heights.indices) {
                val h = bar + (height - bar) * heights[i]
                val x = i * w + (w - bar) / 2
                val y = (height - h) / 2
                canvas.drawRoundRect(x, y, x + bar, y + h, bar / 2, bar / 2, pen)
            }
        }
    }

    private class GestureGlyph(context:Context,ink:Int,private val gesture:Gesture):View(context) {
        private val pen=Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color=ink
            strokeWidth=1.6f
            strokeCap=Paint.Cap.ROUND
        }

        init { importantForAccessibility=IMPORTANT_FOR_ACCESSIBILITY_NO }

        override fun onDraw(canvas:Canvas) {
            canvas.save()
            canvas.scale(width/16f,height/12f)
            when(gesture) {
                Gesture.FORWARD, Gesture.BACK, Gesture.LEFT, Gesture.RIGHT -> {
                    if(gesture==Gesture.BACK || gesture==Gesture.LEFT) { canvas.translate(16f,0f);canvas.scale(-1f,1f) }
                    for(x in if(gesture!=Gesture.FORWARD && gesture!=Gesture.BACK) listOf(6f) else listOf(3f,9f)) {
                        canvas.drawLine(x,2.5f,x+3.5f,6f,pen)
                        canvas.drawLine(x+3.5f,6f,x,9.5f,pen)
                    }
                }
                Gesture.PRESS -> {
                    canvas.drawCircle(8f,6f,2.6f,pen)
                    pen.style=Paint.Style.STROKE
                    canvas.drawCircle(8f,6f,5f,pen)
                    pen.style=Paint.Style.FILL
                }
                Gesture.HOLD -> {
                    canvas.drawLine(3f,4f,13f,4f,pen)
                    canvas.drawLine(3f,8f,13f,8f,pen)
                }
                Gesture.DOUBLE_TAP -> {
                    canvas.drawCircle(5f,6f,1.6f,pen); canvas.drawCircle(11f,6f,1.6f,pen)
                }
                Gesture.TAP -> {
                    canvas.drawCircle(8f,3.5f,1.3f,pen)
                    canvas.drawCircle(8f,8.5f,1.3f,pen)
                }
            }
            canvas.restore()
        }
    }

    fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
    private class Glyph(context: Context, ink: Int) : View(context) {
        var kind = Symbol.GUIDE
            set(value) { if (field != value) { field = value; invalidate() } }
        private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = ink; style = Paint.Style.STROKE; strokeWidth = 1.8f; strokeCap = Paint.Cap.ROUND
        }
        init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }
        override fun onDraw(c: Canvas) {
            c.save()
            c.scale(width / 24f, height / 24f)
            when (kind) {
                Symbol.CAMERA -> {
                    c.drawRoundRect(2f,6f,22f,21f,3f,3f,pen)
                    c.drawLine(8f,3f,15f,3f,pen); c.drawCircle(12f,13f,4f,pen)
                }
                Symbol.MICROPHONE -> {
                    c.drawRoundRect(9f,2f,15f,15f,3f,3f,pen)
                    c.drawArc(5f,6f,19f,18f,0f,180f,false,pen)
                    c.drawLine(12f,18f,12f,22f,pen); c.drawLine(9f,22f,15f,22f,pen)
                }
                Symbol.SCAN -> {
                    c.drawRoundRect(3f,4f,21f,20f,2f,2f,pen)
                    c.drawLine(7f,10f,17f,10f,pen);c.drawLine(7f,14f,14f,14f,pen)
                }
                Symbol.GUIDE -> {
                    val bubble = android.graphics.Path().apply {
                        moveTo(5f,4f); lineTo(19f,4f); quadTo(21f,4f,21f,7f); lineTo(21f,14f)
                        quadTo(21f,17f,18f,17f); lineTo(11f,17f); lineTo(6f,21f); lineTo(6f,17f)
                        quadTo(3f,17f,3f,14f); lineTo(3f,7f); quadTo(3f,4f,5f,4f); close()
                    }
                    c.drawPath(bubble,pen)
                }
                Symbol.QUESTION -> {
                    c.drawArc(7f,3f,17f,13f,180f,245f,false,pen)
                    c.drawLine(12f,13f,12f,16f,pen)
                    c.drawCircle(12f,20f,1f,pen)
                }
                Symbol.CHECK -> {
                    c.drawLine(3.5f,12.5f,9f,18f,pen)
                    c.drawLine(9f,18f,21f,5.5f,pen)
                }
                Symbol.CALENDAR -> {
                    c.drawRoundRect(3f,5f,21f,21f,2.5f,2.5f,pen)
                    c.drawLine(3f,10f,21f,10f,pen)
                    c.drawLine(8f,3f,8f,7f,pen); c.drawLine(16f,3f,16f,7f,pen)
                    c.drawLine(8f,14.5f,10f,14.5f,pen); c.drawLine(14f,14.5f,16f,14.5f,pen)
                }
                Symbol.PERSON -> {
                    c.drawCircle(12f,8f,4f,pen)
                    c.drawArc(4.5f,14f,19.5f,28f,180f,180f,false,pen)
                }
            }
            c.restore()
        }
    }

    private companion object { val INK = 0xff50ff50.toInt() }
}
