package ph.gridgo.onlinekeepalive

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The JavaScript side of the "You're online" service.
 *
 * `hooks/useOnlineKeepAlive.ts` decides when it should run and what the notice
 * says; this module starts, updates and stops `OnlineKeepAliveService`.
 *
 * `start` resolves only once Android has actually promoted the service to the
 * foreground (true) or refused it (false) — never on the start request alone.
 * A `stop` that arrives while promotion is pending is held until promotion
 * has happened, because tearing a service down before its `startForeground`
 * can crash the app on Android 15.
 */
class OnlineKeepAliveModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  override fun definition() = ModuleDefinition {
    Name("OnlineKeepAlive")

    // `adoptChannelSuffix`: the trip location service's channel. While its
    // notification is up, this service takes over that notification's id, so
    // the hand-back replaces it in place and two never show at once.
    AsyncFunction("start") { title: String, body: String, channel: String, adoptChannelSuffix: String, promise: Promise ->
      OnlineKeepAliveService.content = OnlineNotice(title, body, channel)
      OnlineKeepAliveService.request(context, adoptedId(adoptChannelSuffix), promise)
    }

    Function("stop") {
      OnlineKeepAliveService.requestStop(context)
    }

    Function("isRunning") {
      OnlineKeepAliveService.promoted()
    }
  }

  /** The id of this app's live trip-location notice, or null. */
  private fun adoptedId(channelSuffix: String): Int? {
    if (channelSuffix.isEmpty() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    return try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.activeNotifications.firstOrNull { it.notification.channelId?.endsWith(":$channelSuffix") == true }?.id
    } catch (_: Exception) {
      null
    }
  }
}
