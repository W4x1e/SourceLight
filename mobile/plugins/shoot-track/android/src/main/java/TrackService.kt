package app.sourcelight.track

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import java.io.File
import java.io.FileWriter

/**
 * The recording: a foreground service asking Android's LocationManager for a
 * position every [EXTRA_INTERVAL] ms and appending each to [EXTRA_FILE].
 *
 * GPS always; the network provider too, but its fixes are only kept while GPS
 * has said nothing for a while (indoors, under a roof), as they are much
 * coarser. If Android kills the app, START_STICKY brings the service back and
 * it carries on into the same file, where Android still lets it have the
 * position: from Android 14 it mostly doesn't until the app is opened. Then a
 * notification says the recording stopped, and the app keeps what there is as a
 * track when it opens (`keep_left_tracks`).
 */
class TrackService : Service(), LocationListener {

    companion object {
        const val EXTRA_FILE = "file"
        const val EXTRA_INTERVAL = "intervalMs"
        /** The notification's words: they come with the start, in the app's language. */
        const val EXTRA_CHANNEL = "channel"
        const val EXTRA_TITLE = "title"
        const val EXTRA_TEXT = "text"
        const val EXTRA_STOPPED_TITLE = "stoppedTitle"
        const val EXTRA_STOPPED_TEXT = "stoppedText"
        private const val CHANNEL = "shoot_track"
        private const val NOTIFICATION = 7041
        private const val STOPPED = 7042
        private const val PREFS = "shoot_track"
        /** Network fixes are kept after this long without a GPS one. */
        private const val GPS_SILENCE_MS = 30_000L

        @Volatile var recording = false
        @Volatile var file: String? = null
        @Volatile var points = 0
        @Volatile var lastFixMs = 0L
        @Volatile var lastAccuracy = 0f
        @Volatile private var lastGpsMs = 0L

        fun savedFile(context: Context): String? =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(EXTRA_FILE, null)

        fun forget(context: Context) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
            file = null
            points = 0
            lastFixMs = 0L
        }
    }

    private var writer: FileWriter? = null
    private var manager: LocationManager? = null

    override fun onBind(intent: Intent?): IBinder? = null

    @SuppressLint("MissingPermission") // checked by the plugin before starting
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // A restart after Android killed the app has no intent: carry on.
        val path = intent?.getStringExtra(EXTRA_FILE) ?: prefs.getString(EXTRA_FILE, null)
        val interval = intent?.getLongExtra(EXTRA_INTERVAL, 10_000L) ?: prefs.getLong(EXTRA_INTERVAL, 10_000L)
        if (path == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        val channel = intent?.getStringExtra(EXTRA_CHANNEL) ?: prefs.getString(EXTRA_CHANNEL, null) ?: "SourceLight"
        val title = intent?.getStringExtra(EXTRA_TITLE) ?: prefs.getString(EXTRA_TITLE, null) ?: "SourceLight"
        val text = intent?.getStringExtra(EXTRA_TEXT) ?: prefs.getString(EXTRA_TEXT, null) ?: ""
        val stoppedTitle = intent?.getStringExtra(EXTRA_STOPPED_TITLE) ?: prefs.getString(EXTRA_STOPPED_TITLE, null) ?: "SourceLight"
        val stoppedText = intent?.getStringExtra(EXTRA_STOPPED_TEXT) ?: prefs.getString(EXTRA_STOPPED_TEXT, null) ?: ""
        prefs.edit()
            .putString(EXTRA_FILE, path)
            .putLong(EXTRA_INTERVAL, interval)
            .putString(EXTRA_CHANNEL, channel)
            .putString(EXTRA_TITLE, title)
            .putString(EXTRA_TEXT, text)
            .putString(EXTRA_STOPPED_TITLE, stoppedTitle)
            .putString(EXTRA_STOPPED_TEXT, stoppedText)
            .apply()

        try {
            startInForeground(channel, title, text)
        } catch (e: RuntimeException) {
            // Only a restart is refused for being in the background: a
            // SecurityException, or not being allowed to start at all. Thrown
            // on, it crashed the app, again at every further restart.
            if (intent != null) throw e
            notifications().notify(
                STOPPED,
                notification(channel, stoppedTitle, stoppedText)
                    .setAutoCancel(true)
                    .build()
            )
            stopSelf()
            return START_NOT_STICKY
        }
        notifications().cancel(STOPPED)

        if (!recording) {
            val target = File(path)
            target.parentFile?.mkdirs()
            points = if (target.exists()) target.readLines().count { it.isNotBlank() } else 0
            writer = FileWriter(target, true)
            file = path
            val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
            manager = lm
            for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
                if (lm.allProviders.contains(provider)) {
                    lm.requestLocationUpdates(provider, interval, 0f, this, Looper.getMainLooper())
                }
            }
            recording = true
        }
        return START_STICKY
    }

    override fun onLocationChanged(location: Location) {
        val gps = location.provider == LocationManager.GPS_PROVIDER
        if (gps) {
            lastGpsMs = System.currentTimeMillis()
        } else if (System.currentTimeMillis() - lastGpsMs < GPS_SILENCE_MS) {
            return
        }
        val w = writer ?: return
        val altitude = if (location.hasAltitude()) location.altitude.toString() else ""
        w.write("${location.time},${location.latitude},${location.longitude},${location.accuracy},$altitude\n")
        w.flush()
        points += 1
        lastFixMs = location.time
        lastAccuracy = location.accuracy
    }

    // Older Android calls these, and their defaults throw on some versions.
    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}

    override fun onDestroy() {
        manager?.removeUpdates(this)
        writer?.close()
        writer = null
        recording = false
        super.onDestroy()
    }

    private fun notifications() = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    /** A notification that opens the app. */
    private fun notification(channel: String, title: String, text: String): Notification.Builder {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notifications().createNotificationChannel(
                NotificationChannel(CHANNEL, channel, NotificationManager.IMPORTANCE_LOW)
            )
        }
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }
        return builder
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(open)
    }

    private fun startInForeground(channel: String, title: String, text: String) {
        val notification = notification(channel, title, text)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(NOTIFICATION, notification)
        }
    }
}
