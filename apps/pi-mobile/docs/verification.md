# Verify a build

Start with the [build and demo commands](../README.md#development). The demo has no file transfer or real notifications.
Use an account and channel authorized for testing. Never embed a real token in a fixture, APK, test script or shell command.
A test bot may be able to read unrelated channels. Don't dump its event stream, authorization headers or post bodies into logs.

## Device checks

- Open a thread in Release. With the keyboard open, check that the composer and send button are visible.
  Confirm code scrolls horizontally, and enlarge the font in Settings before trying again.
- Search locally, then remove the demo through Settings. Reopen it. This exercises closing a database with an FTS5 index.
  On Android with Expo SQLite 55 the default statement sweep could abort inside `exsqlite3_finalize` on close.
  Check `adb logcat -b crash` for native crashes, not only React Native errors.
  See the option in [storage](../src/features/storage/index.ts).
- On your first real login skip setup. Return through Settings. Grant and deny notifications, then change battery optimization.
  Check that Android's actual state is reflected, including after returning from the system UI.
- Lock the device. From a second account send a new post, a mention and a reply in the test channel.
  Check the active account's mute and push levels, hidden previews and tap destination. Edits should not create new alerts.
- Switch between Wi-Fi and cellular. Try airplane mode while reading and sending.
  Confirm queued messages persist across a cold launch and reconcile in order without needing to refresh.
  Check what happens when a server response goes missing in [outbox tests](../src/features/storage/index.test.ts).
- Upload a small photo and document. Open them offline after downloading. Confirm another account can't see their content.
  Test a sign-out while a file is still being prepared. Verify unsent work is removed only after confirmation.

## What a green check means

- `bun run check` checks types, catches floating promises and keeps direct network, token and SQLite imports out of chat screens.
  Its database tests exercise the real SQL through Bun SQLite, not the Android native bridge.
- `bun run apk` adds Android compilation, native notification policy tests and APK signing verification.
- `bun run test:android` drives the installed app, including an application restart and on-device search.
  None of the commands needs a real account. A green run doesn't prove your server settings or phone power policy work.

## Investigating a failure

- An expired login can be renewed on the same server and user without removing local drafts.
- If messages are stale, check the conversation's history fetch and socket reconnect separately.
  Only successfully synchronized views can send read receipts. Saved and pinned posts don't advance the channel paging boundary.
- If messages arrive in the app but alerts don't, check both the service status and Android's New messages category.
  Notification delivery and local message synchronization are separate.
  See the [service limitations](../modules/pi-background/README.md).
