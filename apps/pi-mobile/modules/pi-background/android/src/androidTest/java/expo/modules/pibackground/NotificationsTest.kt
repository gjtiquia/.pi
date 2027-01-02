package expo.modules.pibackground

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Test

class NotificationsTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext
  private val tap = PendingIntent.getActivity(context, 0, Intent(Intent.ACTION_VIEW).setPackage(context.packageName),
    PendingIntent.FLAG_IMMUTABLE)
  private val headline = "Pi Mobile test report"
  private val firstLine = "Four checks passed."
  private val detail = "One skipped: emulator offline."
  private val post = IncomingPost("post", "channel", "thread", headline, "$firstLine\n$detail", true)

  @Test fun hidesContentInBothPrivateModeAndThePublicLockScreenVersion() {
    val hidden = Notifications.messageNotification(context, post, false, tap)
    val shown = Notifications.messageNotification(context, post, true, tap)
    for (notification in listOf(hidden, checkNotNull(shown.publicVersion))) {
      check(notification.extras.getCharSequence(Notification.EXTRA_TITLE) == "Pi Mobile")
      check(notification.extras.getCharSequence(Notification.EXTRA_TEXT) == "New message")
      check(!notification.extras.containsKey(Notification.EXTRA_BIG_TEXT))
    }
    for (notification in listOf(hidden, shown)) {
      check(notification.visibility == Notification.VISIBILITY_PRIVATE)
      check(notification.contentIntent == tap)
      check(notification.flags and Notification.FLAG_AUTO_CANCEL != 0)
    }
    check(shown.extras.getCharSequence(Notification.EXTRA_TEXT) == firstLine)
    check(shown.extras.getCharSequence(Notification.EXTRA_BIG_TEXT) == post.body)
  }

  @Test fun expandsAndCollapsesInTheSystemShade() {
    val device = UiDevice.getInstance(instrumentation)
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= 33) {
      instrumentation.uiAutomation.grantRuntimePermission(context.packageName, Manifest.permission.POST_NOTIFICATIONS)
    }
    Notifications.createChannels(context)
    try {
      manager.notify(77, Notifications.messageNotification(context, post, true, tap))
      check(device.openNotification())
      checkNotNull(device.wait(Until.findObject(By.text(headline)), 5000)) { "Test notification missing" }
      // The first alert in the shade can start expanded. Exercise both directions either way.
      if (device.hasObject(By.textContains(detail))) {
        toggle(device)
        check(device.wait(Until.gone(By.textContains(detail)), 3000))
      }
      check(device.wait(Until.hasObject(By.text(firstLine)), 3000))
      toggle(device)
      check(device.wait(Until.hasObject(By.textContains(detail)), 3000)) { "Expanded text missing" }
      toggle(device)
      check(device.wait(Until.gone(By.textContains(detail)), 3000))
      check(device.wait(Until.hasObject(By.text(firstLine)), 3000))
    } finally {
      manager.cancel(77)
      device.pressBack()
    }
  }

  private fun toggle(device: UiDevice) {
    var row = device.findObject(By.text(headline))
    while (row != null) {
      val button = row.findObject(By.res("android", "expand_button"))
      if (button != null) {
        button.click()
        return
      }
      row = row.parent
    }
    error("Expand button not found")
  }
}
