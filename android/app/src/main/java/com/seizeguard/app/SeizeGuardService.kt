package com.seizeguard.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.database.ContentObserver
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.concurrent.Executors
import kotlin.math.sqrt

class SeizeGuardService : Service(), SensorEventListener {

    companion object {
        const val PREFS_NAME = "seizeguard_native_prefs"
        const val KEY_GUARD_ACTIVE = "guard_active"
        const val KEY_SENSITIVITY = "sensitivity"
        const val KEY_SUPABASE_URL = "supabase_url"
        const val KEY_SUPABASE_ANON_KEY = "supabase_anon_key"
        const val KEY_ACCESS_TOKEN = "access_token"
        const val KEY_REFRESH_TOKEN = "refresh_token"
        const val KEY_USER_ID = "user_id"
        const val KEY_CIRCLE_IDS = "circle_ids"
        const val KEY_LAST_LAT = "last_lat"
        const val KEY_LAST_LNG = "last_lng"
        const val KEY_HAS_LAST_COORDS = "has_last_coords"

        const val ACTION_START_GUARD = "com.seizeguard.app.ACTION_START_GUARD"
        const val ACTION_STOP_GUARD = "com.seizeguard.app.ACTION_STOP_GUARD"
        const val ACTION_UPDATE_CONFIG = "com.seizeguard.app.ACTION_UPDATE_CONFIG"
        const val ACTION_CANCEL_ALERT = "com.seizeguard.app.ACTION_CANCEL_ALERT"
        const val ACTION_SIMULATE_ALERT = "com.seizeguard.app.ACTION_SIMULATE_ALERT"
        const val ACTION_TOGGLE_MUTE = "com.seizeguard.app.ACTION_TOGGLE_MUTE"
        const val ACTION_EXTERNAL_ALERT = "com.seizeguard.app.ACTION_EXTERNAL_ALERT"
        const val EXTRA_ALERT_REASON = "alert_reason"

        private const val CHANNEL_PROTECTION_ID = "seizeguard_protection_channel"
        private const val CHANNEL_ALERT_ID = "seizeguard_alert_channel"
        private const val FOREGROUND_NOTIFICATION_ID = 4101
        private const val CHECKIN_NOTIFICATION_ID = 4102
        private const val SENT_NOTIFICATION_ID = 4103

        private const val COUNTDOWN_TOTAL_SECONDS = 20
        private const val PEAK_DEBOUNCE_MS = 140L
        private const val POST_EVENT_COOLDOWN_MS = 3500L

        private const val VOLUME_WINDOW_MS = 3000L
        private const val VOLUME_THRESHOLD = 5
        private const val VOLUME_DEBOUNCE_MS = 60L

        private const val SCREEN_TOGGLE_WINDOW_MS = 4000L
        private const val SCREEN_TOGGLE_THRESHOLD = 4

        @Volatile
        var isServiceRunning: Boolean = false
            private set

        @Volatile
        var isCountdownActive: Boolean = false
            private set

        @Volatile
        var currentSecondsLeft: Int = 0
            private set

        @Volatile
        var isAlarmMuted: Boolean = false
            private set

        @Volatile
        var lastCooldownUntil: Long = 0L
            private set

        var eventListener: NativeServiceListener? = null
    }

    interface NativeServiceListener {
        fun onCountdownStarted(secondsLeft: Int, reason: String)
        fun onCountdownTick(secondsLeft: Int)
        fun onCountdownCancelled()
        fun onAlertDispatched(success: Boolean, message: String)
        fun onMagnitudeSample(magnitude: Double)
    }

    private data class SensitivityThresholds(
        val harshThreshold: Float,
        val moderateThreshold: Float,
        val minPeaks: Int,
        val windowMs: Long
    )

    private lateinit var sensorManager: SensorManager
    private var accelerometer: Sensor? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private val networkExecutor = Executors.newSingleThreadExecutor()

    private var gravityX = 0f
    private var gravityY = 0f
    private var gravityZ = 0f
    private var hasGravityEstimate = false

    private val recentPeaks = ArrayDeque<Long>()
    private var lastPeakAt = 0L
    private var lastUiSampleAt = 0L
    private var cooldownUntil = 0L

    private var sensitivity = "balanced"
    private var countdownRunnable: Runnable? = null
    private var activeReason = "auto_fall"

    private var mediaPlayer: MediaPlayer? = null
    private var toneGenerator: ToneGenerator? = null
    private var toneRunnable: Runnable? = null
    private var vibrator: Vibrator? = null

    private val screenToggleTimestamps = ArrayDeque<Long>()
    private val volumeChangeTimestamps = ArrayDeque<Long>()
    private var lastVolumeEventAt = 0L
    private val lastStreamVolumes = mutableMapOf<Int, Int>()
    private var audioManager: AudioManager? = null
    private var isHardwareDetectorsRegistered = false

    private val screenToggleReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            if (action != Intent.ACTION_SCREEN_ON && action != Intent.ACTION_SCREEN_OFF) return

            val now = System.currentTimeMillis()
            if (isCountdownActive || now < cooldownUntil) return

            val cutoff = now - SCREEN_TOGGLE_WINDOW_MS
            while (screenToggleTimestamps.isNotEmpty() && screenToggleTimestamps.first() < cutoff) {
                screenToggleTimestamps.removeFirst()
            }
            screenToggleTimestamps.addLast(now)

            if (screenToggleTimestamps.size >= SCREEN_TOGGLE_THRESHOLD) {
                screenToggleTimestamps.clear()
                triggerCountdown("power_button_toggle")
            }
        }
    }

    private val volumeObserver = object : ContentObserver(mainHandler) {
        override fun onChange(selfChange: Boolean, uri: Uri?) {
            super.onChange(selfChange, uri)
            val now = System.currentTimeMillis()
            if (isCountdownActive || now < cooldownUntil) return

            val uriSegment = uri?.lastPathSegment ?: ""
            val isVolumeUri = uriSegment.startsWith("volume_")
            val streamChanged = didAnyStreamVolumeChange()

            if (!isVolumeUri && !streamChanged) return
            if (now - lastVolumeEventAt < VOLUME_DEBOUNCE_MS) return
            lastVolumeEventAt = now

            val cutoff = now - VOLUME_WINDOW_MS
            while (volumeChangeTimestamps.isNotEmpty() && volumeChangeTimestamps.first() < cutoff) {
                volumeChangeTimestamps.removeFirst()
            }
            volumeChangeTimestamps.addLast(now)

            if (volumeChangeTimestamps.size >= VOLUME_THRESHOLD) {
                volumeChangeTimestamps.clear()
                triggerCountdown("volume_button_mash")
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true
        createNotificationChannels()

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        accelerometer = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager

        vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val manager = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
            manager.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        loadPrefsConfig()

        when (intent?.action) {
            ACTION_STOP_GUARD -> {
                cancelCountdownInternal()
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_UPDATE_CONFIG -> {
                // Config already reloaded from SharedPreferences
                if (!isServiceRunning) {
                    startProtectionForeground()
                }
            }

            ACTION_CANCEL_ALERT -> {
                cancelCountdownInternal()
            }

            ACTION_SIMULATE_ALERT -> {
                startProtectionForeground()
                triggerCountdown("simulated")
            }

            ACTION_TOGGLE_MUTE -> {
                setMutedInternal(!isAlarmMuted)
            }

            ACTION_EXTERNAL_ALERT -> {
                startProtectionForeground()
                registerAccelerometer()
                registerHardwareDetectors()
                acquireWakeLock()
                val reason = intent.getStringExtra(EXTRA_ALERT_REASON) ?: "erratic_touch"
                if (!isCountdownActive && System.currentTimeMillis() >= cooldownUntil) {
                    triggerCountdown(reason)
                }
            }

            ACTION_START_GUARD, null -> {
                startProtectionForeground()
                registerAccelerometer()
                registerHardwareDetectors()
                acquireWakeLock()
            }
        }

        return START_STICKY
    }

    override fun onDestroy() {
        isServiceRunning = false
        cancelCountdownInternal(notifyCancelled = false)
        unregisterHardwareDetectors()
        try {
            sensorManager.unregisterListener(this)
        } catch (_: Exception) {
        }
        releaseWakeLock()
        networkExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun loadPrefsConfig() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        sensitivity = prefs.getString(KEY_SENSITIVITY, "balanced") ?: "balanced"
    }

    private fun getThresholds(): SensitivityThresholds {
        return when (sensitivity.lowercase()) {
            "gentle" -> SensitivityThresholds(18.0f, 6.5f, 4, 2200L)
            "standard" -> SensitivityThresholds(29.0f, 13.5f, 6, 2500L)
            else -> SensitivityThresholds(23.0f, 9.5f, 5, 2400L)
        }
    }

    private fun createNotificationChannels() {
        val nm = getSystemService(NotificationManager::class.java) ?: return

        val protectionChannel = NotificationChannel(
            CHANNEL_PROTECTION_ID,
            "SeizeGuard Background Protection",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps fall and shake monitoring active while using other apps."
            setShowBadge(false)
        }

        val alertChannel = NotificationChannel(
            CHANNEL_ALERT_ID,
            "SeizeGuard Emergency Check-In",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Urgent 20-second check-in alerts before notifying your Care Circle."
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        nm.createNotificationChannel(protectionChannel)
        nm.createNotificationChannel(alertChannel)
    }

    private fun startProtectionForeground() {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            100,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, CHANNEL_PROTECTION_ID)
            .setContentTitle("SeizeGuard Protection Active")
            .setContentText("Monitoring falls & motion in the background")
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(openPending)
            .build()

        val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }

        ServiceCompat.startForeground(this, FOREGROUND_NOTIFICATION_ID, notification, serviceType)
    }

    private fun registerAccelerometer() {
        val sensor = accelerometer ?: return
        sensorManager.unregisterListener(this)
        sensorManager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME)
    }

    private fun snapshotStreamVolumes() {
        val am = audioManager ?: return
        val streams = intArrayOf(
            AudioManager.STREAM_MUSIC,
            AudioManager.STREAM_RING,
            AudioManager.STREAM_NOTIFICATION,
            AudioManager.STREAM_ALARM
        )
        for (stream in streams) {
            lastStreamVolumes[stream] = am.getStreamVolume(stream)
        }
    }

    private fun didAnyStreamVolumeChange(): Boolean {
        val am = audioManager ?: return false
        var changed = false
        val streams = intArrayOf(
            AudioManager.STREAM_MUSIC,
            AudioManager.STREAM_RING,
            AudioManager.STREAM_NOTIFICATION,
            AudioManager.STREAM_ALARM
        )
        for (stream in streams) {
            val current = am.getStreamVolume(stream)
            val prev = lastStreamVolumes[stream]
            if (prev != null && prev != current) {
                changed = true
            }
            lastStreamVolumes[stream] = current
        }
        return changed
    }

    private fun registerHardwareDetectors() {
        if (isHardwareDetectorsRegistered) return
        isHardwareDetectorsRegistered = true

        val screenFilter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        ContextCompat.registerReceiver(
            this,
            screenToggleReceiver,
            screenFilter,
            ContextCompat.RECEIVER_EXPORTED
        )

        snapshotStreamVolumes()
        contentResolver.registerContentObserver(
            Settings.System.CONTENT_URI,
            true,
            volumeObserver
        )
    }

    private fun unregisterHardwareDetectors() {
        if (!isHardwareDetectorsRegistered) return
        isHardwareDetectorsRegistered = false

        try {
            unregisterReceiver(screenToggleReceiver)
        } catch (_: Exception) {
        }
        try {
            contentResolver.unregisterContentObserver(volumeObserver)
        } catch (_: Exception) {
        }
        screenToggleTimestamps.clear()
        volumeChangeTimestamps.clear()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "SeizeGuard::MotionMonitorWakeLock"
        ).apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
        }
        wakeLock = null
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // No-op
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event?.sensor?.type != Sensor.TYPE_ACCELEROMETER) return

        val ax = event.values[0]
        val ay = event.values[1]
        val az = event.values[2]

        if (!hasGravityEstimate) {
            gravityX = ax
            gravityY = ay
            gravityZ = az
            hasGravityEstimate = true
            return
        }

        val alpha = 0.8f
        gravityX = alpha * gravityX + (1f - alpha) * ax
        gravityY = alpha * gravityY + (1f - alpha) * ay
        gravityZ = alpha * gravityZ + (1f - alpha) * az

        val dx = ax - gravityX
        val dy = ay - gravityY
        val dz = az - gravityZ
        val magnitude = sqrt((dx * dx + dy * dy + dz * dz).toDouble()).toFloat()

        val now = System.currentTimeMillis()
        if (now - lastUiSampleAt >= 160L) {
            lastUiSampleAt = now
            eventListener?.onMagnitudeSample(magnitude.toDouble())
        }

        if (isCountdownActive || now < cooldownUntil) return

        val thresholds = getThresholds()

        // 1. Harsh drop / impact detection
        if (magnitude >= thresholds.harshThreshold) {
            recentPeaks.clear()
            triggerCountdown("fall_impact")
            return
        }

        // 2. Repeated moderate shaking over a short rolling window
        if (magnitude >= thresholds.moderateThreshold && now - lastPeakAt >= PEAK_DEBOUNCE_MS) {
            lastPeakAt = now
            val cutoff = now - thresholds.windowMs
            while (recentPeaks.isNotEmpty() && recentPeaks.first() < cutoff) {
                recentPeaks.removeFirst()
            }
            recentPeaks.addLast(now)

            if (recentPeaks.size >= thresholds.minPeaks) {
                recentPeaks.clear()
                triggerCountdown("repeated_shake")
            }
        }
    }

    private fun triggerCountdown(reason: String) {
        if (isCountdownActive) return

        isCountdownActive = true
        isAlarmMuted = false
        currentSecondsLeft = COUNTDOWN_TOTAL_SECONDS
        activeReason = reason

        startNativeAlarm()
        startNativeVibration()
        postCheckInNotification(COUNTDOWN_TOTAL_SECONDS)
        eventListener?.onCountdownStarted(COUNTDOWN_TOTAL_SECONDS, reason)

        val runnable = object : Runnable {
            override fun run() {
                if (!isCountdownActive) return
                val next = currentSecondsLeft - 1
                if (next <= 0) {
                    finishCountdownAndSendSos()
                    return
                }
                currentSecondsLeft = next
                postCheckInNotification(next)
                eventListener?.onCountdownTick(next)
                mainHandler.postDelayed(this, 1000L)
            }
        }
        countdownRunnable = runnable
        mainHandler.postDelayed(runnable, 1000L)
    }

    private fun cancelCountdownInternal(notifyCancelled: Boolean = true) {
        val wasActive = isCountdownActive
        isCountdownActive = false
        currentSecondsLeft = 0
        isAlarmMuted = false
        cooldownUntil = System.currentTimeMillis() + POST_EVENT_COOLDOWN_MS
        lastCooldownUntil = cooldownUntil
        screenToggleTimestamps.clear()
        volumeChangeTimestamps.clear()
        snapshotStreamVolumes()

        countdownRunnable?.let { mainHandler.removeCallbacks(it) }
        countdownRunnable = null

        stopNativeAlarm()
        stopNativeVibration()
        dismissCheckInNotification()

        if (wasActive && notifyCancelled) {
            eventListener?.onCountdownCancelled()
        }
    }

    private fun finishCountdownAndSendSos() {
        isCountdownActive = false
        currentSecondsLeft = 0
        isAlarmMuted = false
        cooldownUntil = System.currentTimeMillis() + POST_EVENT_COOLDOWN_MS
        lastCooldownUntil = cooldownUntil
        screenToggleTimestamps.clear()
        volumeChangeTimestamps.clear()
        snapshotStreamVolumes()

        countdownRunnable?.let { mainHandler.removeCallbacks(it) }
        countdownRunnable = null

        stopNativeAlarm()
        stopNativeVibration()
        dismissCheckInNotification()

        dispatchSosToSupabaseInBackground()
    }

    private fun postCheckInNotification(secondsLeft: Int) {
        val nm = getSystemService(NotificationManager::class.java) ?: return

        val cancelIntent = Intent(this, SeizeGuardActionReceiver::class.java).apply {
            action = SeizeGuardActionReceiver.ACTION_IM_OKAY
        }
        val cancelPending = PendingIntent.getBroadcast(
            this,
            201,
            cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val fullScreenPending = PendingIntent.getActivity(
            this,
            202,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val reasonLabel = when (activeReason) {
            "volume_button_mash" -> "Rapid volume button presses detected."
            "power_button_toggle" -> "Rapid power button toggling detected."
            "erratic_touch" -> "Erratic screen tapping detected."
            "rapid_app_switch" -> "Rapid app switching detected."
            "simulated" -> "Simulated alert test."
            else -> "Motion detected."
        }

        val notification = NotificationCompat.Builder(this, CHANNEL_ALERT_ID)
            .setContentTitle("SeizeGuard Check-In — Tap I'm Okay within ${secondsLeft}s")
            .setContentText("$reasonLabel Care Circle SOS will be sent if not canceled.")
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(fullScreenPending)
            .setFullScreenIntent(fullScreenPending, true)
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "I'm Okay",
                cancelPending
            )
            .build()

        nm.notify(CHECKIN_NOTIFICATION_ID, notification)
    }

    private fun dismissCheckInNotification() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.cancel(CHECKIN_NOTIFICATION_ID)
    }

    private fun postSosSentNotification(circleCount: Int) {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            203,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val body = if (circleCount > 0) {
            "Active SOS alert sent to your Care Circle with your location."
        } else {
            "Episode logged to SeizeGuard. Join a Care Circle to notify caregivers."
        }

        val notification = NotificationCompat.Builder(this, CHANNEL_ALERT_ID)
            .setContentTitle("SeizeGuard SOS Alert Sent")
            .setContentText(body)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()

        nm.notify(SENT_NOTIFICATION_ID, notification)
    }

    private fun startNativeAlarm() {
        stopNativeAlarm()
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)

            if (uri != null) {
                val player = MediaPlayer().apply {
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    setDataSource(this@SeizeGuardService, uri)
                    isLooping = true
                    prepare()
                    setVolume(1.0f, 1.0f)
                    start()
                }
                mediaPlayer = player
                return
            }
        } catch (_: Exception) {
            stopNativeAlarm()
        }

        // Fallback loud ToneGenerator alarm
        try {
            val tg = ToneGenerator(AudioManager.STREAM_ALARM, 100)
            toneGenerator = tg
            val beepTask = object : Runnable {
                override fun run() {
                    if (!isCountdownActive || isAlarmMuted) return
                    toneGenerator?.startTone(ToneGenerator.TONE_CDMA_EMERGENCY_RINGBACK, 450)
                    mainHandler.postDelayed(this, 650L)
                }
            }
            toneRunnable = beepTask
            mainHandler.post(beepTask)
        } catch (_: Exception) {
        }
    }

    private fun setMutedInternal(muted: Boolean) {
        isAlarmMuted = muted
        try {
            mediaPlayer?.setVolume(if (muted) 0f else 1f, if (muted) 0f else 1f)
        } catch (_: Exception) {
        }
        if (muted) {
            stopNativeVibration()
        } else if (isCountdownActive) {
            startNativeVibration()
        }
    }

    private fun stopNativeAlarm() {
        toneRunnable?.let { mainHandler.removeCallbacks(it) }
        toneRunnable = null
        try {
            mediaPlayer?.stop()
        } catch (_: Exception) {
        }
        try {
            mediaPlayer?.release()
        } catch (_: Exception) {
        }
        mediaPlayer = null

        try {
            toneGenerator?.release()
        } catch (_: Exception) {
        }
        toneGenerator = null
    }

    private fun startNativeVibration() {
        try {
            val pattern = longArrayOf(0L, 450L, 250L, 450L)
            vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } catch (_: Exception) {
        }
    }

    private fun stopNativeVibration() {
        try {
            vibrator?.cancel()
        } catch (_: Exception) {
        }
    }

    private fun resolveBestLocation(): Pair<Double, Double>? {
        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (hasFine || hasCoarse) {
            try {
                val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager
                if (lm != null) {
                    val candidates = mutableListOf<Location>()
                    if (hasFine && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)?.let {
                            candidates.add(it)
                        }
                    }
                    if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)?.let {
                            candidates.add(it)
                        }
                    }
                    val best = candidates.maxByOrNull { it.time }
                    if (best != null) {
                        return Pair(best.latitude, best.longitude)
                    }
                }
            } catch (_: Exception) {
            }
        }

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.getBoolean(KEY_HAS_LAST_COORDS, false)) {
            val lat = java.lang.Double.longBitsToDouble(prefs.getLong(KEY_LAST_LAT, 0L))
            val lng = java.lang.Double.longBitsToDouble(prefs.getLong(KEY_LAST_LNG, 0L))
            return Pair(lat, lng)
        }
        return null
    }

    private fun dispatchSosToSupabaseInBackground() {
        networkExecutor.execute {
            val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val supabaseUrl = prefs.getString(KEY_SUPABASE_URL, "")?.trimEnd('/') ?: ""
            val anonKey = prefs.getString(KEY_SUPABASE_ANON_KEY, "") ?: ""
            var accessToken = prefs.getString(KEY_ACCESS_TOKEN, "") ?: ""
            val refreshToken = prefs.getString(KEY_REFRESH_TOKEN, "") ?: ""
            val userId = prefs.getString(KEY_USER_ID, "") ?: ""
            val circleIdsRaw = prefs.getString(KEY_CIRCLE_IDS, "[]") ?: "[]"

            if (supabaseUrl.isEmpty() || anonKey.isEmpty() || accessToken.isEmpty() || userId.isEmpty()) {
                mainHandler.post {
                    eventListener?.onAlertDispatched(
                        false,
                        "Missing Supabase credentials for background alert."
                    )
                }
                return@execute
            }

            val circleIds = mutableListOf<String>()
            try {
                val arr = JSONArray(circleIdsRaw)
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i, "")
                    if (id.isNotEmpty()) circleIds.add(id)
                }
            } catch (_: Exception) {
            }

            val coords = resolveBestLocation()
            var sosSuccess = true

            val resolvedTriggerType = when (activeReason) {
                "erratic_touch" -> "erratic_touch"
                "rapid_app_switch" -> "rapid_app_switch"
                "volume_button_mash" -> "volume_button_mash"
                "power_button_toggle" -> "power_button_toggle"
                else -> "auto_fall"
            }

            if (circleIds.isNotEmpty()) {
                val buildSosPayload: (String) -> String = { tType ->
                    val arr = JSONArray()
                    for (circleId in circleIds) {
                        val row = JSONObject().apply {
                            put("triggered_by", userId)
                            put("circle_id", circleId)
                            if (coords != null) {
                                put("lat", coords.first)
                                put("lng", coords.second)
                            } else {
                                put("lat", JSONObject.NULL)
                                put("lng", JSONObject.NULL)
                            }
                            put("trigger_type", tType)
                            put("status", "active")
                        }
                        arr.put(row)
                    }
                    arr.toString()
                }

                var code = postRestJson(
                    "$supabaseUrl/rest/v1/sos_events",
                    anonKey,
                    accessToken,
                    buildSosPayload(resolvedTriggerType)
                )

                if (code == 401 && refreshToken.isNotEmpty()) {
                    val refreshed = refreshSupabaseToken(supabaseUrl, anonKey, refreshToken)
                    if (refreshed != null) {
                        accessToken = refreshed
                        code = postRestJson(
                            "$supabaseUrl/rest/v1/sos_events",
                            anonKey,
                            accessToken,
                            buildSosPayload(resolvedTriggerType)
                        )
                    }
                }

                // Fallback to 'auto_fall' if database constraint wasn't migrated yet
                if (code == 400 && resolvedTriggerType != "auto_fall") {
                    code = postRestJson(
                        "$supabaseUrl/rest/v1/sos_events",
                        anonKey,
                        accessToken,
                        buildSosPayload("auto_fall")
                    )
                }

                sosSuccess = code in 200..299
            }

            // Log corresponding seizure_logs record
            val logObj = JSONObject().apply {
                put("user_id", userId)
                if (circleIds.isNotEmpty()) {
                    put("circle_id", circleIds[0])
                } else {
                    put("circle_id", JSONObject.NULL)
                }
                put("occurred_at", Instant.now().toString())
                put("duration_seconds", 0)
                put("source", "auto_fall")
                put(
                    "notes",
                    "Background motion alert ($activeReason) uncancelled after ${COUNTDOWN_TOTAL_SECONDS}s countdown"
                )
            }

            postRestJson(
                "$supabaseUrl/rest/v1/seizure_logs",
                anonKey,
                accessToken,
                logObj.toString()
            )

            mainHandler.post {
                postSosSentNotification(circleIds.size)
                eventListener?.onAlertDispatched(
                    sosSuccess,
                    if (sosSuccess) {
                        if (circleIds.isNotEmpty()) {
                            "Background SOS alert sent to your Care Circle."
                        } else {
                            "Episode logged to Seizure Tracker."
                        }
                    } else {
                        "Background SOS insert failed. Please check connection."
                    }
                )
            }
        }
    }

    private fun refreshSupabaseToken(
        supabaseUrl: String,
        anonKey: String,
        refreshToken: String
    ): String? {
        return try {
            val url = URL("$supabaseUrl/auth/v1/token?grant_type=refresh_token")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10000
                readTimeout = 10000
                doOutput = true
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Content-Type", "application/json")
            }

            val body = JSONObject().put("refresh_token", refreshToken).toString()
            OutputStreamWriter(conn.outputStream).use { it.write(body) }

            val status = conn.responseCode
            if (status !in 200..299) {
                conn.disconnect()
                return null
            }

            val responseText = BufferedReader(InputStreamReader(conn.inputStream)).use {
                it.readText()
            }
            conn.disconnect()

            val json = JSONObject(responseText)
            val newAccess = json.optString("access_token", "")
            val newRefresh = json.optString("refresh_token", "")
            if (newAccess.isNotEmpty()) {
                val editor = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                editor.putString(KEY_ACCESS_TOKEN, newAccess)
                if (newRefresh.isNotEmpty()) {
                    editor.putString(KEY_REFRESH_TOKEN, newRefresh)
                }
                editor.apply()
                newAccess
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun postRestJson(
        endpoint: String,
        anonKey: String,
        accessToken: String,
        jsonBody: String
    ): Int {
        return try {
            val url = URL(endpoint)
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10000
                readTimeout = 10000
                doOutput = true
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Prefer", "return=minimal")
            }
            OutputStreamWriter(conn.outputStream).use { it.write(jsonBody) }
            val code = conn.responseCode
            conn.disconnect()
            code
        } catch (_: Exception) {
            -1
        }
    }
}
