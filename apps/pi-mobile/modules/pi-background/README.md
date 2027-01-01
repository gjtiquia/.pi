# Pi Background (Android)

Use a native Expo build. Expo Go has no service: the optional bridge returns all-false status and ignores commands.
After granting notification permission, call `start` while the activity is visible.
It schedules startup, so `getStatus()` need not show `running` immediately.
Call `stop` on logout or disable. A new account or token cancels the old socket, pending requests and retries.

## Delivery limits

- The service keeps credentials in memory. It does not restart after process death, force-stop or reboot.
  Open the app to reconnect. Doze, battery restrictions, vendor policies and network loss can delay or prevent delivery.
  The battery button asks Android for an exemption only on an explicit tap. Users can revoke it from Android's list.
  Declaring REQUEST_IGNORE_BATTERY_OPTIMIZATIONS is for this personal build without an FCM relay.
  Revisit Android and store policies before distributing.
- The low-importance connection notification stays active even when the UI is visible.
  Message alerts only appear in the background, after Android reports that the last activity stopped.
  Transient errors retry with jitter up to two minutes between attempts. There is no missed-message replay.
- The service checks the account's push default and fetches membership settings for each channel on its first background post.
  If membership cannot be checked, it skips that alert. Local mutes and remote mutes take priority.
  Mention detection uses server mentions, thread followers, direct/group messages and an explicit username fallback.
  This is not the server's push gateway: availability, schedules and thread preferences may differ.

## Foreground service declaration

Android [specialUse](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use) fits this socket.
It listens for messages without a push gateway. It is neither a finite data sync nor a cross-device SMS handoff (`remoteMessaging`).
The manifest explains the subtype. Google Play distribution requires a foreground service declaration and review;
choosing `specialUse` does not guarantee approval or exemption from background-start restrictions.

Test notification policy after prebuild: run `./gradlew :pi-background:testDebugUnitTest` from the generated `android/` directory.
