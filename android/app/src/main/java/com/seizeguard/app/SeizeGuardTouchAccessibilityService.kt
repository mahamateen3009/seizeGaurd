package com.seizeguard.app

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.view.accessibility.AccessibilityEvent
import androidx.core.content.ContextCompat

class SeizeGuardTouchAccessibilityService : AccessibilityService() {

    companion object {
        private const val TOUCH_WINDOW_MS = 2500L
        private const val TOUCH_THRESHOLD = 12
        private const val TOUCH_DEDUP_MS = 35L

        private const val SWITCH_WINDOW_MS = 4000L
        private const val SWITCH_THRESHOLD = 5
        private const val SWITCH_COOLDOWN_MS = 4000L
    }

    private val touchTimestamps = ArrayDeque<Long>()
    private val windowSwitchTimestamps = ArrayDeque<Long>()

    private var lastTouchAt = 0L
    private var lastPackageName: String? = null
    private var triggerCooldownUntil = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return

        val prefs = getSharedPreferences(SeizeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        val isGuardActive = prefs.getBoolean(SeizeGuardService.KEY_GUARD_ACTIVE, false)
        if (!isGuardActive || SeizeGuardService.isCountdownActive) {
            return
        }

        val now = System.currentTimeMillis()
        if (now < triggerCooldownUntil || now < SeizeGuardService.lastCooldownUntil) {
            return
        }

        when (event.eventType) {
            AccessibilityEvent.TYPE_VIEW_CLICKED -> {
                if (now - lastTouchAt < TOUCH_DEDUP_MS) return
                lastTouchAt = now

                val cutoff = now - TOUCH_WINDOW_MS
                while (touchTimestamps.isNotEmpty() && touchTimestamps.first() < cutoff) {
                    touchTimestamps.removeFirst()
                }
                touchTimestamps.addLast(now)

                if (touchTimestamps.size >= TOUCH_THRESHOLD) {
                    touchTimestamps.clear()
                    windowSwitchTimestamps.clear()
                    triggerCooldownUntil = now + SWITCH_COOLDOWN_MS
                    notifyForegroundService("erratic_touch")
                }
            }

            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> {
                val pkg = event.packageName?.toString() ?: return
                // Ignore transient system UI overlays (volume bar, notification shade)
                if (pkg == "com.android.systemui") return
                if (pkg == lastPackageName) return
                lastPackageName = pkg

                val cutoff = now - SWITCH_WINDOW_MS
                while (windowSwitchTimestamps.isNotEmpty() && windowSwitchTimestamps.first() < cutoff) {
                    windowSwitchTimestamps.removeFirst()
                }
                windowSwitchTimestamps.addLast(now)

                if (windowSwitchTimestamps.size >= SWITCH_THRESHOLD) {
                    windowSwitchTimestamps.clear()
                    touchTimestamps.clear()
                    triggerCooldownUntil = now + SWITCH_COOLDOWN_MS
                    notifyForegroundService("rapid_app_switch")
                }
            }
        }
    }

    override fun onInterrupt() {
        touchTimestamps.clear()
        windowSwitchTimestamps.clear()
    }

    private fun notifyForegroundService(reason: String) {
        val intent = Intent(this, SeizeGuardService::class.java).apply {
            action = SeizeGuardService.ACTION_EXTERNAL_ALERT
            putExtra(SeizeGuardService.EXTRA_ALERT_REASON, reason)
        }
        ContextCompat.startForegroundService(this, intent)
    }
}
