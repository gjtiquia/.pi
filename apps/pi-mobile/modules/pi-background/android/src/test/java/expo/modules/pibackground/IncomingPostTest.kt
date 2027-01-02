package expo.modules.pibackground

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Test

class IncomingPostTest {
  private val post = JSONObject().put("id", "reply").put("channel_id", "room").put("user_id", "sender")
    .put("message", "New task").put("root_id", "thread")
  private val data = JSONObject().put("channel_type", "P").put("post", post)
  private val event = JSONObject().put("event", "posted").put("data", data)
  private val channel = JSONObject().put("push", "default")

  private fun parse() = incomingPost(event, "me", "alex")
  private fun alerts(push: String = "mention") = checkNotNull(parse()).shouldNotify(channel, push)

  @Test fun parsesStringEncodedRepliesAndTopLevelPosts() {
    data.put("post", post.toString())
    val reply = checkNotNull(parse())
    check(reply.rootId == "thread" && reply.id == "reply" && reply.channelId == "room")
    data.put("post", post.put("root_id", "").toString())
    check(parse()?.rootId == "reply")
    data.put("post", "not json")
    check(parse() == null)
  }

  @Test fun preservesMultilineTextBeyondTheOldPreviewCutoff() {
    val body = "Test results\n\n" + "passed ".repeat(40) + "\nOne skipped"
    post.put("message", body)
    check(parse()?.body == body)
  }

  @Test fun truncatesOnlyAtTheAndroidLimitAndKeepsEmojiIntact() {
    val body = "a".repeat(5118) + "😀" + "more"
    post.put("message", body)
    check(parse()?.body == "a".repeat(5118) + "…")
    post.put("message", body.take(5120))
    check(parse()?.body == body.take(5120))
  }

  @Test fun describesFileOnlyPostsWithoutExposingFilenames() {
    post.put("message", "  ").put("file_ids", JSONArray().put("private-file"))
    check(parse()?.body == "Sent an attachment")
    post.remove("file_ids")
    check(parse()?.body == "New message")
  }

  @Test fun suppressesSelfEditsDeletesAndSilentPosts() {
    event.put("event", "post_edited")
    check(parse() == null)
    event.put("event", "posted")
    post.put("user_id", "me")
    check(parse() == null)
    post.put("user_id", "sender").put("edit_at", 42)
    check(parse() == null)
    post.put("edit_at", 0).put("delete_at", 42)
    check(parse() == null)
    post.put("delete_at", 0).put("props", JSONObject().put("silent_notification", true))
    check(parse() == null)
  }

  @Test fun honorsChannelOverridesAndMutedDirectMessages() {
    check(!alerts() && alerts("all"))
    channel.put("push", "all")
    check(alerts())
    channel.put("push", "mention")
    check(!alerts("all"))
    data.put("channel_type", "D")
    check(alerts())
    channel.put("push", "none")
    check(!alerts("all"))
    channel.put("push", "all").put("mark_unread", "mention")
    check(!alerts())
  }

  @Test fun matchesServerMentionsOrExplicitUsernameWithoutPrefixMatches() {
    post.put("message", "@alex-s @alex.s contact@alex")
    check(!alerts())
    post.put("message", "Thanks @Alex.")
    check(alerts())
    data.put("mentions", JSONArray().put("someone"))
    check(!alerts())
    data.put("mentions", JSONArray().put("me").toString())
    check(alerts() && !alerts("none"))
  }
}
