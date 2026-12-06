package org.mochiapps.glasses.companion

import android.content.Intent
import android.content.res.ColorStateList
import android.content.Context
import android.os.Bundle
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import org.mochiapps.glasses.shared.HudCardView
import org.mochiapps.glasses.shared.HudCardView.Gesture
import org.mochiapps.glasses.shared.HudCardView.GestureHint
import kotlin.math.abs

/** The in-app and floating cards have the same gestures and TalkBack actions. */
internal class PhoneHudControls(ctx:Context, private val runtime:PhoneRuntime) {
    val view=HudCardView(ctx,onPhone=true)
    private var shown=PhoneCard()
    private var scrollKey=""
    private var downX=0f
    private var downY=0f
    private var downTicket=""
    private var downSession:String?=null
    private var moved=false
    private var horizontal=false
    private var held=false
    private val touchSlop=android.view.ViewConfiguration.get(ctx).scaledTouchSlop
    private var hints=emptyList<GestureHint>()

    companion object {
        const val WIDTH_DP = 380
        const val BOTTOM_DP = 88
        const val WRITE = "org.mochiapps.glasses.phone.WRITE_QUESTION"
    }

    private fun back() = runtime.hudEnd(shown.ticket)

    init {
        view.onPhoneScroll { y -> if(scrollKey.isNotEmpty()) runtime.hudScroll=scrollKey to y }
        view.minimumHeight=view.dp(48)
        view.isClickable=true
        view.isFocusable=true
        view.importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_YES
        view.setOnClickListener { if(shown.ticket.isEmpty()) runtime.hudTalk() else runtime.hudConfirm(shown.ticket) }
        view.setOnLongClickListener {
            if (!runtime.canWriteFromHud) return@setOnLongClickListener false
            ctx.startActivity(Intent(ctx, MainActivity::class.java).setAction(WRITE)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
            true
        }
        val detector=GestureDetector(ctx,object:GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e:MotionEvent)=true
            override fun onLongPress(e: MotionEvent) {
                held = !moved && sameCard() && runtime.canWriteFromHud
            }
            override fun onDoubleTapEvent(e:MotionEvent):Boolean {
                if(e.actionMasked==MotionEvent.ACTION_UP && !moved && downTicket.isEmpty() && sameCard()) view.performClick()
                return true
            }
        })
        view.phoneTouch = { event ->
            val dx=event.rawX-downX
            val dy=event.rawY-downY
            when(event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX=event.rawX;downY=event.rawY;downTicket=shown.ticket;downSession=runtime.session?.id;moved=false;horizontal=false;held=false
                    view.scrollTouch(event)
                    view.animate().cancel();view.translationX=0f;view.backgroundTintList=null
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!moved && maxOf(abs(dx),abs(dy))>touchSlop) {
                        moved = true
                        held = false
                        horizontal = abs(dx)>abs(dy)*1.5f
                        if (horizontal) view.scrollTouch(event,cancel=true)
                    }
                    if (!horizontal && !held) view.scrollTouch(event)
                    if (horizontal && !held && (dx>0 || downTicket.isNotEmpty())) {
                        view.translationX=(dx*.22f).coerceIn(-view.dp(36).toFloat(),view.dp(36).toFloat())
                        if (abs(dx)>=actionDistance()) view.backgroundTintList=ColorStateList.valueOf(
                            if (dx>0) 0xff8f3500.toInt() else 0xff0a655c.toInt())
                        else view.backgroundTintList=null
                    }
                }
                MotionEvent.ACTION_UP -> {
                    if (!horizontal) view.scrollTouch(event,cancel=held)
                    if (held && !moved && maxOf(abs(dx),abs(dy))<=touchSlop && sameCard()) view.performLongClick()
                    if (horizontal && !held && sameCard() && abs(dx)>=actionDistance() && abs(dx)>abs(dy)*1.5f) {
                        if (dx>0) back() else if (downTicket.isNotEmpty()) runtime.hudConfirm(downTicket)
                    }
                    settle()
                }
                MotionEvent.ACTION_CANCEL -> { view.scrollTouch(event,cancel=true);settle() }
            }
            detector.onTouchEvent(event)
            true
        }
        view.accessibilityDelegate=object:View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host:View,info:AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host,info)
                if (runtime.canWriteFromHud) info.addAction(AccessibilityNodeInfo.AccessibilityAction(
                    AccessibilityNodeInfo.ACTION_LONG_CLICK, "Write a question"))
                else { info.isLongClickable = false; info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_LONG_CLICK) }
                val forward=hints.firstOrNull { it.gesture==Gesture.LEFT }
                val voice=hints.firstOrNull { it.gesture==Gesture.DOUBLE_TAP }
                val backward=hints.firstOrNull { it.gesture==Gesture.RIGHT }
                if(voice!=null || forward!=null) info.addAction(AccessibilityNodeInfo.AccessibilityAction(
                    AccessibilityNodeInfo.ACTION_CLICK, (forward ?: voice)?.label))
                else info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK)
                if(forward!=null) info.addAction(AccessibilityNodeInfo.AccessibilityAction(R.id.hud_confirm,forward.label))
                if(backward!=null) info.addAction(AccessibilityNodeInfo.AccessibilityAction(R.id.hud_cancel,backward.label))
                info.isScrollable=view.hasNextPage || view.hasPreviousPage
                if(view.hasNextPage) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
                if(view.hasPreviousPage) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
            }
            override fun performAccessibilityAction(host:View,action:Int,args:Bundle?):Boolean = when(action) {
                R.id.hud_confirm -> { if(shown.ticket.isNotEmpty()) runtime.hudConfirm(shown.ticket);true }
                R.id.hud_cancel -> { back();true }
                AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> { view.pageBy(1);true }
                AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> { view.pageBy(-1);true }
                else -> super.performAccessibilityAction(host,action,args)
            }
        }
    }

    private fun actionDistance() = maxOf(view.dp(88).toFloat(),view.width*.32f)
    private fun sameCard()=downTicket==shown.ticket && downSession==runtime.session?.id
    private fun settle() { view.backgroundTintList=null; view.animate().translationX(0f).setDuration(120).start() }

    fun update(card:PhoneCard) {
        if (shown.thumbnail !== card.thumbnail) view.showThumbnail(card.thumbnail)
        shown=card
        val recording=runtime.phase==MicPhase.Recording || runtime.manualVisualRecording || card.title=="Listening"
        val aligning=card.ticket.isNotBlank() && runtime.session?.pending=="align"
        hints=when {
            card.ticket.isNotEmpty() -> listOf(GestureHint(Gesture.LEFT,if(aligning) "Retake" else "Confirm"),
                GestureHint(Gesture.RIGHT,if(aligning) "Use photo" else "Cancel"))
            recording -> listOf(GestureHint(Gesture.DOUBLE_TAP,"Send"),GestureHint(Gesture.RIGHT,"Cancel"))
            card==PhoneCard() -> listOf(GestureHint(Gesture.DOUBLE_TAP,"Speak"))
            runtime.nativeVisualRunning && !runtime.manualVisualRunning -> listOf(GestureHint(Gesture.RIGHT,"End"))
            else -> listOf(GestureHint(Gesture.DOUBLE_TAP,"Speak"),GestureHint(Gesture.RIGHT,"End"))
        }
        val symbol=when {
            card.checked -> HudCardView.Symbol.CHECK
            card.ticket.isNotEmpty() -> HudCardView.Symbol.QUESTION
            recording -> HudCardView.Symbol.MICROPHONE
            card.title.contains("Read",true) -> HudCardView.Symbol.SCAN
            else -> HudCardView.Symbol.GUIDE
        }
        if (runtime.canWriteFromHud)
            hints = hints + GestureHint(Gesture.PRESS,"Write")
        val key=listOf(runtime.session?.id,card.ticket,card.title,card.body.take(64)).joinToString("|")
        val restore=runtime.hudScroll?.takeIf { scrollKey.isEmpty() && it.first==key }?.second
        scrollKey=key
        view.display(card.title,card.body,symbol,card.tip,hints)
        if(restore!=null) view.post { if(scrollKey==key) view.restorePhoneScroll(restore) }
        val description=listOf(card.title,card.body,card.tip).filter(String::isNotBlank).joinToString(". ")
        if(view.contentDescription!=description) view.contentDescription=description
        view.accessibilityLiveRegion=View.ACCESSIBILITY_LIVE_REGION_NONE
    }
}
