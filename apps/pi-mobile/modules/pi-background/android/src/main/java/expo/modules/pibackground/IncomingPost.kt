package expo.modules.pibackground

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal class IncomingPost(
  val id: String,
  val channelId: String,
  val rootId: String,
  val title: String,
  val body: String,
  private val directOrMentioned: Boolean
) {
  fun shouldNotify(channel: JSONObject, defaultPush: String): Boolean {
    if (channel.optString("mark_unread") == "mention") return false
    val push = channel.optString("push").takeUnless { it.isBlank() || it == "default" } ?: defaultPush
    return when (push) {
      "none" -> false
      "all" -> true
      else -> directOrMentioned
    }
  }
}

internal fun incomingPost(event: JSONObject, userId: String, username: String): IncomingPost? {
  if (event.optString("event") != "posted") return null
  val data = event.optJSONObject("data") ?: return null
  val post = data.nestedObject("post") ?: return null
  val author = post.optString("user_id")
  if (author.isBlank() || author == userId || post.optString("type").startsWith("system_")) return null
  if (post.optLong("edit_at") != 0L || post.optLong("delete_at") != 0L) return null
  val props = post.optJSONObject("props")
  if (props?.optBoolean("silent_notification") == true && !props.optBoolean("force_notification")) return null

  val id = post.optString("id")
  val channel = post.optString("channel_id")
  val root = (post.opt("root_id") as? String).takeUnless { it.isNullOrBlank() } ?: id
  if (!validId.matches(id) || !validId.matches(channel) || !validId.matches(root)) return null

  val message = post.optString("message")
  val direct = data.optString("channel_type") in setOf("D", "G")
  val mentioned = data.includesUser("mentions", userId) || data.includesUser("followers", userId) ||
    (!data.has("mentions") && username.isNotBlank() && explicitMention(username).containsMatchIn(message))
  val sender = data.optString("sender_name").ifBlank { "New message" }
  val room = data.optString("channel_display_name")
  val title = if (direct || room.isBlank()) sender else "$sender in $room"
  val body = message.ifBlank {
    if ((post.optJSONArray("file_ids")?.length() ?: 0) > 0) "Sent an attachment" else "New message"
  }
  return IncomingPost(id, channel, root, title.preview(120), body.preview(5120), direct || mentioned)
}

// NotificationCompat limits each text field to 5,120 UTF-16 units. Leave room for
// an ellipsis instead of silently slicing through an emoji at the framework boundary.
private fun String.preview(limit: Int): String {
  if (length <= limit) return this
  val end = if (this[limit - 2].isHighSurrogate()) limit - 2 else limit - 1
  return take(end) + "…"
}

private val validId = Regex("[A-Za-z0-9_-]+")

private fun explicitMention(username: String) =
  Regex("(?<![a-z0-9._-])@${Regex.escape(username)}(?![a-z0-9_-]|\\.[a-z0-9])", RegexOption.IGNORE_CASE)

// Mattermost v4 commonly encodes post, channelMember and mentions as JSON strings inside the event.
internal fun JSONObject.nestedObject(key: String): JSONObject? = when (val value = opt(key)) {
  is JSONObject -> value
  is String -> parseObject(value)
  else -> null
}

internal fun parseObject(text: String): JSONObject? = try {
  JSONObject(text)
} catch (_: JSONException) {
  null
}

private fun JSONObject.includesUser(key: String, id: String): Boolean {
  val users = when (val value = opt(key)) {
    is JSONArray -> value
    is String -> try { JSONArray(value) } catch (_: JSONException) { return false }
    else -> return false
  }
  return (0 until users.length()).any { users.optString(it) == id }
}
