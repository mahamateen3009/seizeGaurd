package com.seizeguard.app

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONArray

@CapacitorPlugin(
    name = "SeizeGuardNative",
    permissions = [
        Permission(
            strings = [Manifest.permission.POST_NOTIFICATIONS],
            alias = "notifications"
        ),
        Permission(
            strings = [
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ],
            alias = "location"
        )
    ]
)
class SeizeGuardPlugin : Plugin(), SeizeGuardService.NativeServiceListener {

    override fun load() {
        super.load()
        SeizeGuardService.eventListener = this
    }

    override fun handleOnDestroy() {
        if (SeizeGuardService.eventListener === this) {
            SeizeGuardService.eventListener = null
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun startGuard(call: PluginCall) {
        saveConfigFromCall(call)

        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            requestPermissionForAlias("notifications", call, "onNotificationPermissionResult")
            return
        }

        launchForegroundService()
        call.resolve(buildStatusObject())
    }

    @PermissionCallback
    private fun onNotificationPermissionResult(call: PluginCall) {
        // Start foreground service even if notifications were denied so motion monitoring still works
        launchForegroundService()
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun stopGuard(call: PluginCall) {
        val prefs = context.getSharedPreferences(SeizeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(SeizeGuardService.KEY_GUARD_ACTIVE, false).apply()

        val stopIntent = Intent(context, SeizeGuardService::class.java).apply {
            action = SeizeGuardService.ACTION_STOP_GUARD
        }
        context.startService(stopIntent)
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun updateConfig(call: PluginCall) {
        saveConfigFromCall(call)
        if (SeizeGuardService.isServiceRunning) {
            val updateIntent = Intent(context, SeizeGuardService::class.java).apply {
                action = SeizeGuardService.ACTION_UPDATE_CONFIG
            }
            context.startService(updateIntent)
        }
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun cancelAlert(call: PluginCall) {
        val intent = Intent(context, SeizeGuardService::class.java).apply {
            action = SeizeGuardService.ACTION_CANCEL_ALERT
        }
        context.startService(intent)
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun toggleMute(call: PluginCall) {
        val intent = Intent(context, SeizeGuardService::class.java).apply {
            action = SeizeGuardService.ACTION_TOGGLE_MUTE
        }
        context.startService(intent)
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun simulateAlert(call: PluginCall) {
        saveConfigFromCall(call)
        val intent = Intent(context, SeizeGuardService::class.java).apply {
            action = SeizeGuardService.ACTION_SIMULATE_ALERT
        }
        ContextCompat.startForegroundService(context, intent)
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun getStatus(call: PluginCall) {
        call.resolve(buildStatusObject())
    }

    @PluginMethod
    fun openAccessibilitySettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        context.startActivity(intent)
        call.resolve()
    }

    private fun launchForegroundService() {
        val prefs = context.getSharedPreferences(SeizeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(SeizeGuardService.KEY_GUARD_ACTIVE, true).apply()

        val startIntent = Intent(context, SeizeGuardService::class.java).apply {
            action = SeizeGuardService.ACTION_START_GUARD
        }
        ContextCompat.startForegroundService(context, startIntent)
    }

    private fun saveConfigFromCall(call: PluginCall) {
        val prefs = context.getSharedPreferences(SeizeGuardService.PREFS_NAME, Context.MODE_PRIVATE)
        val editor = prefs.edit()

        call.getString("sensitivity")?.let {
            editor.putString(SeizeGuardService.KEY_SENSITIVITY, it)
        }
        call.getString("supabaseUrl")?.let {
            editor.putString(SeizeGuardService.KEY_SUPABASE_URL, it)
        }
        call.getString("supabaseAnonKey")?.let {
            editor.putString(SeizeGuardService.KEY_SUPABASE_ANON_KEY, it)
        }
        call.getString("accessToken")?.let {
            editor.putString(SeizeGuardService.KEY_ACCESS_TOKEN, it)
        }
        call.getString("refreshToken")?.let {
            editor.putString(SeizeGuardService.KEY_REFRESH_TOKEN, it)
        }
        call.getString("userId")?.let {
            editor.putString(SeizeGuardService.KEY_USER_ID, it)
        }

        val circleIds: JSArray? = call.getArray("circleIds")
        if (circleIds != null) {
            val jsonArr = JSONArray()
            for (i in 0 until circleIds.length()) {
                val id = circleIds.optString(i, "")
                if (id.isNotEmpty()) jsonArr.put(id)
            }
            editor.putString(SeizeGuardService.KEY_CIRCLE_IDS, jsonArr.toString())
        }

        val lat = call.getDouble("lat")
        val lng = call.getDouble("lng")
        if (lat != null && lng != null) {
            editor.putBoolean(SeizeGuardService.KEY_HAS_LAST_COORDS, true)
            editor.putLong(SeizeGuardService.KEY_LAST_LAT, java.lang.Double.doubleToRawLongBits(lat))
            editor.putLong(SeizeGuardService.KEY_LAST_LNG, java.lang.Double.doubleToRawLongBits(lng))
        }

        editor.apply()
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        return try {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return false
            val enabledServices = am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
            val targetClass = SeizeGuardTouchAccessibilityService::class.java.name
            if (enabledServices.any {
                    it.resolveInfo?.serviceInfo?.packageName == context.packageName &&
                        it.resolveInfo?.serviceInfo?.name == targetClass
                }
            ) {
                return true
            }

            val enabledSetting = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: ""
            enabledSetting.contains("${context.packageName}/$targetClass") ||
                enabledSetting.contains("${context.packageName}/.${SeizeGuardTouchAccessibilityService::class.java.simpleName}")
        } catch (_: Exception) {
            false
        }
    }

    private fun buildStatusObject(): JSObject {
        return JSObject().apply {
            put("isRunning", SeizeGuardService.isServiceRunning)
            put("isCountdownActive", SeizeGuardService.isCountdownActive)
            put("secondsLeft", SeizeGuardService.currentSecondsLeft)
            put("isMuted", SeizeGuardService.isAlarmMuted)
            put("isAccessibilityEnabled", isAccessibilityServiceEnabled())
        }
    }

    override fun onCountdownStarted(secondsLeft: Int, reason: String) {
        val data = JSObject().apply {
            put("secondsLeft", secondsLeft)
            put("reason", reason)
        }
        notifyListeners("countdownStarted", data)
    }

    override fun onCountdownTick(secondsLeft: Int) {
        val data = JSObject().apply {
            put("secondsLeft", secondsLeft)
        }
        notifyListeners("countdownTick", data)
    }

    override fun onCountdownCancelled() {
        notifyListeners("countdownCancelled", JSObject())
    }

    override fun onAlertDispatched(success: Boolean, message: String) {
        val data = JSObject().apply {
            put("success", success)
            put("message", message)
        }
        notifyListeners("alertDispatched", data)
    }

    override fun onMagnitudeSample(magnitude: Double) {
        val data = JSObject().apply {
            put("magnitude", magnitude)
        }
        notifyListeners("magnitudeSample", data)
    }
}
