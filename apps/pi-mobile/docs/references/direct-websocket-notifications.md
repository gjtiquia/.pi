# Direct WebSocket notifications

A foreground app is visible. An Android foreground service can do user-visible work with the app offscreen.
A direct socket needs a running process and a reachable Mattermost server. It is not OS push.

## What to borrow from production apps

- Gotify Android (code) has a native [WebSocket service](https://github.com/gotify/android/blob/211682fddee06bc1b53e9980c8ec9ad72409685b/app/src/main/kotlin/com/github/gotify/service/WebSocketService.kt#L108-L153)
  with a connection-status notification and a network callback. Its
  [connection wrapper](https://github.com/gotify/android/blob/211682fddee06bc1b53e9980c8ec9ad72409685b/app/src/main/kotlin/com/github/gotify/service/WebSocketConnection.kt#L151-L232)
  bounds backoff and ignores callbacks from obsolete connections.
  On reconnect, the [service groups bursts of missed messages](https://github.com/gotify/android/blob/211682fddee06bc1b53e9980c8ec9ad72409685b/app/src/main/kotlin/com/github/gotify/service/WebSocketService.kt#L216-L253);
  the [REST helper pages back to a last-seen numeric message ID](https://github.com/gotify/android/blob/211682fddee06bc1b53e9980c8ec9ad72409685b/app/src/main/kotlin/com/github/gotify/MissedMessageUtil.kt#L10-L53).
  Borrow the ownership and separation of live vs catch-up, not Gotify's ID ordering or its in-memory watermark as a durable checkpoint.
- Official Mattermost Mobile (code) [guards callbacks by client identity](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/managers/websocket_manager.ts#L109-L120)
  and [can close sockets after going to background](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/managers/websocket_manager.ts#L286-L351).
  Its [documented Android push path is Mattermost Push Notification Service to FCM](https://docs.mattermost.com/deployment-guide/mobile/mobile-faq#how-do-push-notifications-work).
  The socket manager is a useful lifecycle reference, not evidence that the official app receives Android background notifications directly from WebSocket.

## Android and Expo limits

- [Expo BackgroundTask](https://docs.expo.dev/versions/latest/sdk/background-task/#android) uses WorkManager on Android.
  Periodic work has a 15-minute minimum interval, runs when system conditions permit, and stops after a user kill until restart.
  Use it at most as a finite catch-up or retry opportunity, not as a live listener or delivery deadline.
- If listening only while the app is visible, recover on resume; offscreen alerts are not guaranteed.
  If listening offscreen in a foreground service is in scope, treat it as native Android integration, not an Expo JS timer.
  Gotify [declares `specialUse`](https://github.com/gotify/android/blob/211682fddee06bc1b53e9980c8ec9ad72409685b/app/src/main/AndroidManifest.xml#L84-L91).
  That is not approval for Pi Mobile: Android documents [service types and Play review](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use),
  [background-start restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start),
  and a [six-hour background budget per 24 hours for `dataSync` when targeting Android 15 or later](https://developer.android.com/develop/background-work/services/fgs/timeout).
  [Notification permission](https://developer.android.com/develop/ui/views/notifications/notification-permission) is a separate control;
  being able to start a service does not mean message alerts will be visible.

## For Pi Mobile

- Own one current connection per session, cancel old retries on sign-out or replacement, and distinguish connecting, live and catching up.
  Reconnect with bounded backoff and use REST to repair gaps rather than treating the next event as proof nothing was missed.
- Separate persistence from alerting. Deduplicate by account/server and canonical post ID.
  Suppress own posts or the active conversation as appropriate, and decide whether catch-up is silent or summarized.
  A refresh should not produce one alert per historical row.
- Verify network handoff, server restart, stale callbacks after sign-out, denied notification permission, screen lock and process death
  on representative devices. A foreground-service deployment would also need user-stop and OEM battery-policy checks.
