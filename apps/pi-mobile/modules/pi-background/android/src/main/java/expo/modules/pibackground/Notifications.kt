package expo.modules.pibackground

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat

internal object Notifications {
  const val CONNECTION_ID = 4101
  private const val MESSAGE_ID = 4102
  private const val CONNECTION = "pi.connection"
  private const val MESSAGES = "pi.messages"

  private fun manager(context: Context) = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  fun enabled(context: Context): Boolean {
    val notifications = manager(context)
    if (!notifications.areNotificationsEnabled()) return false
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
      notifications.getNotificationChannel(MESSAGES)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  fun createChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    manager(context).createNotificationChannels(listOf(
      NotificationChannel(CONNECTION, "Connection status", NotificationManager.IMPORTANCE_LOW).apply {
        setShowBadge(false)
      },
      NotificationChannel(MESSAGES, "New messages", NotificationManager.IMPORTANCE_DEFAULT)
    ))
  }

  fun connection(context: Context, status: String): Notification =
    NotificationCompat.Builder(context, CONNECTION)
      .setSmallIcon(R.drawable.ic_pi_background)
      .setContentTitle("Pi Mobile")
      .setContentText(status)
      .setContentIntent(openApp(context))
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setOnlyAlertOnce(true)
      .setOngoing(true)
      .setShowWhen(false)
      .build()

  fun updateConnection(context: Context, status: String) {
    post(context, null, CONNECTION_ID, connection(context, status))
  }

  fun message(context: Context, config: BackgroundConfig, post: IncomingPost) {
    val uri = Uri.Builder().scheme("pimobile").authority("post")
      .appendPath(config.accountId).appendPath(post.channelId).appendPath(post.rootId).appendPath(post.id).build()
    val tap = openApp(context, uri) ?: return
    val notification = messageNotification(context, post, config.previews, tap)
    post(context, "$MESSAGES:${post.id}", MESSAGE_ID, notification)
  }

  internal fun messageNotification(context: Context, post: IncomingPost, previews: Boolean, tap: PendingIntent): Notification {
    val builder = genericMessage(context)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setContentIntent(tap)
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)

    // Do not attach sensitive extras at all when previews are off. Android can also
    // request the public version independently, e.g. when the lock screen hides details.
    if (previews) {
      builder.setContentTitle(post.title)
        .setContentText(post.body.lineSequence().firstOrNull { it.isNotBlank() }?.trim() ?: "New message")
        .setStyle(NotificationCompat.BigTextStyle().bigText(post.body))
        .setPublicVersion(genericMessage(context).build())
    }
    return builder.build()
  }

  private fun genericMessage(context: Context): NotificationCompat.Builder {
    return NotificationCompat.Builder(context, MESSAGES)
      .setSmallIcon(R.drawable.ic_pi_background)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setContentTitle("Pi Mobile")
      .setContentText("New message")
  }

  private fun post(context: Context, tag: String?, id: Int, notification: Notification) {
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    manager(context).notify(tag, id, notification)
  }

  fun clearMessages(context: Context) {
    val notifications = manager(context)
    for (item in notifications.activeNotifications) {
      if (item.id == MESSAGE_ID && item.tag?.startsWith("$MESSAGES:") == true) {
        notifications.cancel(item.tag, item.id)
      }
    }
  }

  private fun openApp(context: Context, uri: Uri? = null): PendingIntent? {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    val intent = if (uri == null) launch else Intent(Intent.ACTION_VIEW)
      .setComponent(launch.component ?: return null)
      .setData(uri)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}
