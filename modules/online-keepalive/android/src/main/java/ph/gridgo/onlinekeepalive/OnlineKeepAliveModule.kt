package ph.gridgo.onlinekeepalive

import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The JavaScript side of the "You're online" service.
 *
 * `hooks/useOnlineKeepAlive.ts` decides when it should run and what the notice
 * says; this module only starts, updates and stops `OnlineKeepAliveService`.
 */
class OnlineKeepAliveModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  override fun definition() = ModuleDefinition {
    Name("OnlineKeepAlive")

    // Resolves false when Android will not start it: GRIDGO in the background
    // on Android 12+, with nothing else of its in the foreground.
    Function("start") { title: String, body: String, channel: String ->
      OnlineKeepAliveService.content = OnlineNotice(title, body, channel)
      val running = OnlineKeepAliveService.instance
      if (running != null) {
        running.post { running.refreshNotice() }
        return@Function true
      }
      try {
        val intent = Intent(context, OnlineKeepAliveService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    Function("stop") {
      context.stopService(Intent(context, OnlineKeepAliveService::class.java))
    }

    Function("isRunning") {
      OnlineKeepAliveService.instance != null
    }
  }
}
