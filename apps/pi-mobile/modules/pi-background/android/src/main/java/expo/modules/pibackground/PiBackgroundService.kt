package expo.modules.pibackground

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import okhttp3.HttpUrl
import kotlin.random.Random

class PiBackgroundService : Service() {
  companion object {
    @Volatile internal var statusChanged: ((String, Boolean) -> Unit)? = null
    private var pending: BackgroundConfig? = null
    private var active: PiBackgroundService? = null
    @Volatile internal var running = false
      private set
    @Volatile internal var connected = false
      private set

    private fun visible() = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)

    internal fun start(context: Context, config: BackgroundConfig) {
      val api = config.apiRoot()
      if (api == null || !Notifications.enabled(context)) {
        stop(context)
        return
      }

      val service = active
      if (service != null) {
        service.configure(api, config)
        return
      }

      // The activity must be visible when requesting a foreground service on Android 12+.
      if (!visible()) {
        pending = null
        return
      }
      val starting = pending != null
      pending = config
      if (starting) return
      try {
        ContextCompat.startForegroundService(context, Intent(context, PiBackgroundService::class.java))
      } catch (_: IllegalStateException) {
        // Includes ForegroundServiceStartNotAllowedException if the app just went into the background.
        pending = null
      } catch (_: SecurityException) {
        pending = null
      }
    }

    internal fun stop(context: Context) {
      pending = null
      active?.shutdown()
      Notifications.clearMessages(context)
    }
  }

  private val main = Handler(Looper.getMainLooper())
  private var config: BackgroundConfig? = null
  private var connection: MattermostConnection? = null
  private var retryMs = 2_000L

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val requested = pending
    pending = null
    if (active === this && requested == null) return START_NOT_STICKY
    try {
      Notifications.createChannels(this)
      val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
      ServiceCompat.startForeground(this, Notifications.CONNECTION_ID, Notifications.connection(this, "Connecting…"), type)
    } catch (_: IllegalStateException) {
      stopSelf(startId)
      return START_NOT_STICKY
    } catch (_: SecurityException) {
      stopSelf(startId)
      return START_NOT_STICKY
    }

    val api = requested?.apiRoot()
    if (requested == null || api == null || !Notifications.enabled(this)) {
      // A stop can arrive before Android delivers the start command. Still honor the promotion deadline.
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf(startId)
      return START_NOT_STICKY
    }
    active = this
    running = true
    configure(api, requested)
    return START_NOT_STICKY
  }

  private fun configure(api: HttpUrl, next: BackgroundConfig) {
    val previous = config
    config = next
    if (previous?.sameSession(next) == true) {
      if (previous.previews && !next.previews) Notifications.clearMessages(this)
      return
    }
    disconnect()
    Notifications.clearMessages(this)
    retryMs = 2_000L
    connect(api)
  }

  private fun connect(api: HttpUrl) {
    val account = config ?: return
    if (!Notifications.enabled(this)) {
      stop(this)
      return
    }
    Notifications.updateConnection(this, "Connecting…")
    connection = MattermostConnection(
      api, account,
      onConnected = {
        connected = true
        statusChanged?.invoke(account.accountId, true)
        Notifications.updateConnection(this, "Listening for new messages")
        // Don't reset backoff on a connection that repeatedly drops right after authentication.
        main.postDelayed({ retryMs = 2_000L }, 60_000L)
      },
      onDisconnected = { unauthorized ->
        if (unauthorized) {
          stop(this)
        } else {
          disconnect()
          Notifications.updateConnection(this, "Disconnected. Retrying…")
          main.postDelayed({ connect(api) }, Random.nextLong(retryMs / 2, retryMs + 1))
          retryMs = (retryMs * 2).coerceAtMost(120_000L)
        }
      },
      canNotify = { channelId -> !visible() && config?.muted?.contains(channelId) == false },
      notify = { post ->
        val current = config
        if (current != null && Notifications.enabled(this)) Notifications.message(this, current, post)
      }
    )
    connection?.connect()
  }

  private fun disconnect() {
    main.removeCallbacksAndMessages(null)
    connection?.close()
    connection = null
    if (connected) config?.let { statusChanged?.invoke(it.accountId, false) }
    connected = false
  }

  private fun shutdown() {
    release()
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun release() {
    if (active !== this) return
    active = null
    running = false
    disconnect()
    config = null
  }

  override fun onDestroy() {
    release()
    super.onDestroy()
  }
}
