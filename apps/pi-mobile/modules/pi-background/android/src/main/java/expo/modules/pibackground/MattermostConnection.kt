package expo.modules.pibackground

import android.os.Handler
import android.os.Looper
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

// One attempt. Serialize callbacks with account/settings changes and service teardown on the main looper.
internal class MattermostConnection(
  private val api: HttpUrl,
  private val config: BackgroundConfig,
  private val onConnected: () -> Unit,
  private val onDisconnected: (unauthorized: Boolean) -> Unit,
  private val canNotify: (String) -> Boolean,
  private val notify: (IncomingPost) -> Unit
) : WebSocketListener() {
  private val client = OkHttpClient.Builder()
    .followRedirects(false)
    .followSslRedirects(false)
    .pingInterval(30, TimeUnit.SECONDS)
    .callTimeout(20, TimeUnit.SECONDS)
    .build()
  private val main = Handler(Looper.getMainLooper())
  private val authTimeout = Runnable { onDisconnected(false) }
  private var closed = false
  private var authenticated = false
  private var socket: WebSocket? = null
  private var defaultPush = "mention"
  private val channels = mutableMapOf<String, JSONObject>()
  private val pending = mutableMapOf<String, MutableList<IncomingPost>>()

  fun connect() {
    // Check the session owner and resolve the global push default before accepting any messages.
    get("users/me") { code, user ->
      if (code == 403 || (user != null && user.optString("id") != config.userId)) {
        onDisconnected(true)
      } else if (user == null) {
        onDisconnected(false)
      } else {
        updateUser(user)
        // Use the same authenticated HTTPS upgrade as the UI. Wait for Mattermost's hello, not just HTTP 101.
        socket = client.newWebSocket(request("websocket"), this)
        main.postDelayed(authTimeout, 20_000L)
      }
    }
  }

  fun close() {
    closed = true
    main.removeCallbacksAndMessages(null)
    socket?.cancel()
    client.dispatcher.cancelAll()
    client.connectionPool.evictAll()
    pending.clear()
  }

  override fun onMessage(webSocket: WebSocket, text: String) {
    val event = parseObject(text) ?: return
    val data = event.optJSONObject("data") ?: return
    when (event.optString("event")) {
      "hello" -> dispatch {
        main.removeCallbacks(authTimeout)
        authenticated = true
        onConnected()
      }
      "posted" -> {
        val post = incomingPost(event, config.userId, config.username) ?: return
        dispatch { if (authenticated && canNotify(post.channelId)) checkChannel(post) }
      }
      "channel_member_updated" -> {
        val member = data.nestedObject("channelMember") ?: return
        if (member.optString("user_id") == config.userId) {
          dispatch { applyMembership(member.optString("channel_id"), member) }
        }
      }
      "user_updated" -> {
        val user = data.nestedObject("user") ?: return
        if (user.optString("id") == config.userId) dispatch { updateUser(user) }
      }
    }
  }

  override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = dispatch { onDisconnected(false) }

  override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = dispatch {
    onDisconnected(response?.code == 401 || response?.code == 403)
  }

  private fun updateUser(user: JSONObject) {
    defaultPush = user.optJSONObject("notify_props")?.optString("push", defaultPush) ?: defaultPush
  }

  private fun checkChannel(post: IncomingPost) {
    val channelId = post.channelId
    val props = channels[channelId]
    if (props != null) {
      if (post.shouldNotify(props, defaultPush)) notify(post)
      return
    }

    // Fetch once per active channel per connection. Never alert before checking for a remote mute.
    val waiting = pending[channelId]
    if (waiting != null) {
      if (waiting.size < 20) waiting.add(post)
      return
    }
    pending[channelId] = mutableListOf(post)
    get("channels/$channelId/members/me") { _, member ->
      // A newer channel_member_updated event may already have resolved this request.
      if (channelId in pending) applyMembership(channelId, member)
    }
  }

  private fun applyMembership(channelId: String, member: JSONObject?) {
    val waiting = pending.remove(channelId)
    val props = member?.optJSONObject("notify_props") ?: return
    channels[channelId] = props
    if (waiting != null && canNotify(channelId)) {
      for (post in waiting) if (post.shouldNotify(props, defaultPush)) notify(post)
    }
  }

  private fun request(path: String) = Request.Builder()
    .url(api.newBuilder().addPathSegments(path).build())
    .header("Authorization", "Bearer ${config.token}").build()

  private fun get(path: String, receive: (Int, JSONObject?) -> Unit) {
    client.newCall(request(path)).enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) = dispatch { receive(0, null) }

      override fun onResponse(call: Call, response: Response) {
        val json = try {
          response.use { if (it.isSuccessful) it.body?.string()?.let(::parseObject) else null }
        } catch (_: IOException) {
          null
        }
        dispatch {
          if (response.code == 401) onDisconnected(true) else receive(response.code, json)
        }
      }
    })
  }

  private fun dispatch(action: () -> Unit) {
    main.post { if (!closed) action() }
  }
}
