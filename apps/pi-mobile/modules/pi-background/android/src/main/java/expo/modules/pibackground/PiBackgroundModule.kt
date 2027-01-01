package expo.modules.pibackground

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

// Keep credentials in process memory only, never in a service Intent or a generated toString().
internal class BackgroundConfig : Record {
  @Field var accountId = ""
  @Field var url = ""
  @Field var token = ""
  @Field var userId = ""
  @Field var username = ""
  @Field var muted: List<String> = emptyList()
  @Field var previews = false

  fun apiRoot(): HttpUrl? {
    if (accountId.isBlank() || userId.isBlank() || token.isEmpty() || token.any { it.code !in 33..126 }) return null
    val base = url.toHttpUrlOrNull() ?: return null
    if (!base.isHttps || base.username.isNotEmpty() || base.password.isNotEmpty()) return null
    if (base.query != null || base.fragment != null) return null
    return base.newBuilder().addPathSegments("api/v4/").build()
  }

  fun sameSession(other: BackgroundConfig) =
    accountId == other.accountId && url == other.url && userId == other.userId && token == other.token
}

class PiBackgroundModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext).applicationContext
  private val main = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("PiBackground")
    Events("connection")
    OnStartObserving {
      PiBackgroundService.statusChanged = { id, connected ->
        sendEvent("connection", mapOf("accountId" to id, "connected" to connected))
      }
    }
    OnStopObserving { PiBackgroundService.statusChanged = null }
    OnDestroy { PiBackgroundService.statusChanged = null }

    Function("getStatus") {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      mapOf(
        "batteryExempt" to power.isIgnoringBatteryOptimizations(context.packageName),
        "notifications" to Notifications.enabled(context),
        "running" to PiBackgroundService.running,
        "connected" to PiBackgroundService.connected
      )
    }

    Function("openBatterySettings") {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      val exemptions = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      // Only ask on an explicit tap. Users with an exemption can undo it from Android's list.
      if (power.isIgnoringBatteryOptimizations(context.packageName)) openSettings(exemptions)
      else openSettings(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}")), exemptions)
    }

    Function("openNotificationSettings") {
      val settings = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      } else null
      openSettings(settings)
    }

    Function("start") { config: BackgroundConfig ->
      val app = context
      main.post { PiBackgroundService.start(app, config) }
      Unit
    }

    Function("stop") {
      val app = context
      main.post { PiBackgroundService.stop(app) }
      Unit
    }
  }

  private fun openSettings(preferred: Intent?, fallback: Intent? = null) {
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
    for (intent in listOfNotNull(preferred, fallback, details)) {
      try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return
      } catch (_: ActivityNotFoundException) {
        // Some manufacturers replace the stock Settings activities.
      } catch (_: SecurityException) {
        // Device policy can also block access.
      }
    }
  }
}
