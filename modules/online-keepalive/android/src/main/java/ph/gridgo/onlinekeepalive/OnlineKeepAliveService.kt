package ph.gridgo.onlinekeepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

/** What the notice says. Copy comes from `lib/onlineKeepAlive.ts`. */
data class OnlineNotice(val title: String, val body: String, val channelName: String)

/**
 * "You're online".
 *
 * A foreground service with nothing in it but its notice: being in the
 * foreground is what stops Android closing GRIDGO a few seconds after it
 * leaves the screen, so an offer is on screen the moment the rider is back.
 * No location, no network, no timers — the app's own reads run only while it
 * is on screen, as before.
 *
 * Nothing restarts it: `START_NOT_STICKY`, and closing GRIDGO from recent apps
 * stops it, so it never outlives the app that decides when it is wanted. If
 * Android refuses to put it in the foreground, it stops rather than crash, and
 * `isRunning` reads false.
 */
class OnlineKeepAliveService : Service() {
  companion object {
    private const val CHANNEL_ID = "gridgo_online"
    private const val NOTIFICATION_ID = 0x0A11

    @Volatile var instance: OnlineKeepAliveService? = null
    @Volatile var content = OnlineNotice("", "", "Online status")
  }

  private val main = Handler(Looper.getMainLooper())

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      goForeground()
      instance = this
    } catch (_: Exception) {
      // Android 14+ refusing the type, or any other refusal: stay out of the
      // way rather than crash GRIDGO.
      instance = null
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelf()
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  fun post(block: () -> Unit) {
    main.post(block)
  }

  fun refreshNotice() {
    ensureChannel()
    (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIFICATION_ID, notification())
  }

  private fun goForeground() {
    ensureChannel()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFICATION_ID, notification())
    }
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    // Low: in the shade and the status bar, no sound, no pop-up.
    val channel = NotificationChannel(CHANNEL_ID, content.channelName, NotificationManager.IMPORTANCE_LOW)
    channel.setShowBadge(false)
    manager.createNotificationChannel(channel)
  }

  private fun notification(): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    }
    val launch = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    }
    if (launch != null) {
      builder.setContentIntent(
        PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
      )
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    }
    return builder
      .setContentTitle(content.title)
      .setContentText(content.body)
      .setSmallIcon(smallIcon())
      .setOngoing(true)
      .setShowWhen(false)
      .setCategory(Notification.CATEGORY_SERVICE)
      .build()
  }

  /** The monochrome notification icon expo-notifications installs, else the app icon. */
  private fun smallIcon(): Int {
    val id = resources.getIdentifier("notification_icon", "drawable", packageName)
    return if (id != 0) id else applicationInfo.icon
  }
}
