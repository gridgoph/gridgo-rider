package ph.gridgo.onlinekeepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import expo.modules.kotlin.Promise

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
 * Start and stop go through one state, on the main thread:
 * - a start request is answered (`Promise`) only after `startForeground`
 *   succeeded or was refused;
 * - a stop while promotion is pending is held and carried out right after it,
 *   never before (Android 15 can crash an app whose service is torn down
 *   while it still owes `startForeground`);
 * - promotion that does not come within the deadline answers false.
 *
 * Hand-back from a job: when the trip location notice is up, this service
 * posts under that notice's id. Android keeps a foreground notification while
 * another foreground service of the same app still uses its id, so when the
 * trip service then stops, the notice stays — one notice throughout, now
 * saying "You're online".
 *
 * Nothing restarts it: `START_NOT_STICKY`, and closing GRIDGO from recent apps
 * stops it, so it never outlives the app that decides when it is wanted.
 */
class OnlineKeepAliveService : Service() {
  companion object {
    private const val CHANNEL_ID = "gridgo_online"
    private const val OWN_NOTIFICATION_ID = 0x0A11
    private const val PROMOTION_DEADLINE_MS = 5_000L

    private val main = Handler(Looper.getMainLooper())
    private val deadlineTask = Runnable { if (starting) settle(false) }
    private var instance: OnlineKeepAliveService? = null
    private var pending = mutableListOf<Promise>()
    private var starting = false
    private var stopWhenPromoted = false
    private var notificationId = OWN_NOTIFICATION_ID
    @Volatile var content = OnlineNotice("", "", "Online status")
    @Volatile private var promotedNow = false
    /** The newest stop's request number, recorded on the caller's thread. */
    private val stoppedThrough = java.util.concurrent.atomic.AtomicLong(0L)

    fun promoted(): Boolean = promotedNow

    /** Start, or update a running notice; answers once promotion is known. */
    fun request(context: Context, adoptId: Int?, seq: Long, promise: Promise) {
      main.post {
        // Superseded by a stop the app asked for after this start.
        if (seq <= stoppedThrough.get()) {
          promise.resolve(false)
          return@post
        }
        stopWhenPromoted = false
        val running = instance
        if (running != null && promotedNow) {
          running.refreshNotice()
          promise.resolve(true)
          return@post
        }
        pending.add(promise)
        if (starting) return@post
        starting = true
        notificationId = adoptId ?: OWN_NOTIFICATION_ID
        try {
          val intent = Intent(context, OnlineKeepAliveService::class.java)
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
          main.postDelayed(deadlineTask, PROMOTION_DEADLINE_MS)
        } catch (_: Exception) {
          // Android refused the start itself (GRIDGO in the background with
          // nothing of its in the foreground). Nothing is owed.
          settle(false)
        }
      }
    }

    /** Stop now, or right after a pending promotion. */
    fun requestStop(context: Context, seq: Long) {
      stoppedThrough.accumulateAndGet(seq) { a, b -> maxOf(a, b) }
      main.post {
        if (starting) {
          stopWhenPromoted = true
          return@post
        }
        context.stopService(Intent(context, OnlineKeepAliveService::class.java))
      }
    }

    private fun settle(ok: Boolean) {
      main.removeCallbacks(deadlineTask)
      starting = false
      val answer = ok && !stopWhenPromoted
      val waiting = pending
      pending = mutableListOf()
      waiting.forEach { it.resolve(answer) }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      goForeground()
      promotedNow = true
      // Owed nothing: the deadline already answered false. Stop rather than
      // run unseen by the app.
      val stopNow = stopWhenPromoted || !starting
      settle(true)
      if (stopNow) stopSelf()
    } catch (_: Exception) {
      // Refused promotion (Android 14+ type rules, or any other refusal):
      // say so and leave rather than crash GRIDGO.
      promotedNow = false
      settle(false)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelf()
  }

  override fun onDestroy() {
    if (instance === this) {
      instance = null
      promotedNow = false
    }
    super.onDestroy()
  }

  fun refreshNotice() {
    ensureChannel()
    (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(notificationId, notification())
  }

  private fun goForeground() {
    ensureChannel()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(notificationId, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(notificationId, notification())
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
