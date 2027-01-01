package net.scottmartin.maps

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
import android.graphics.Bitmap
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/** The next turn, as the page tells it. `done` is how much of the trip is behind the car, in percent. */
class Turn(val title: String, val text: String, val far: String, val icon: Bitmap?, val done: Int)

/**
 * Runs during guidance. It does nothing but show the notification: having it is what lets the app go on, and know where it is, with the
 * screen off or behind another app.
 */
class GuideService : Service() {
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?) = null
    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        val now = turn
        if (now == null) { stopSelf(); return START_NOT_STICKY }
        ServiceCompat.startForeground(this, NUMBER, notification(this, now), FOREGROUND_SERVICE_TYPE_LOCATION)
        if (awake == null) awake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "maps:guidance").apply { acquire(LONGEST) }
        // Without the page there is nothing to go on with.
        return START_NOT_STICKY
    }
    /** The app was swiped away. */
    override fun onTaskRemoved(intent: Intent?) { end(this) }
    override fun onDestroy() { awake?.takeIf { it.isHeld }?.release(); awake = null }

    companion object {
        private const val NUMBER = 1
        private const val CHANNEL = "guidance"
        /** Of a drive, in milliseconds. */
        private const val LONGEST = 24 * 3_600_000L
        const val LEAVE = "net.scottmartin.maps.LEAVE"
        private var turn: Turn? = null
        val running get() = turn != null

        fun show(context: Context, next: Turn) {
            val began = turn == null
            turn = next
            val manager = context.getSystemService(NotificationManager::class.java)
            if (began) {
                // Quiet, as the voice says it all.
                manager.createNotificationChannel(NotificationChannel(CHANNEL, "Guidance", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
                context.startForegroundService(Intent(context, GuideService::class.java))
            } else manager.notify(NUMBER, notification(context, next))
        }
        fun end(context: Context) {
            if (turn == null) return
            turn = null
            context.stopService(Intent(context, GuideService::class.java))
        }

        private fun notification(context: Context, t: Turn) = NotificationCompat.Builder(context, CHANNEL).run {
            val open = Intent(context, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            fun press(code: Int, what: Intent) = PendingIntent.getActivity(context, code, what, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            setSmallIcon(R.drawable.arrow)
            setLargeIcon(t.icon)
            setContentTitle(t.title)
            setContentText(t.text)
            setContentIntent(press(0, open))
            addAction(0, "End", press(1, Intent(open).setAction(LEAVE)))
            setCategory(NotificationCompat.CATEGORY_NAVIGATION)
            // Also on a locked screen, at once, and until the drive is over.
            setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            setOngoing(true)
            setOnlyAlertOnce(true)
            setShowWhen(false)
            // From Android 16 on, it is kept on top, with the distance in the status bar.
            setStyle(NotificationCompat.ProgressStyle().setProgress(t.done))
            setRequestPromotedOngoing(true)
            if (t.far.isNotEmpty()) setShortCriticalText(t.far)
            build()
        }
    }
}
