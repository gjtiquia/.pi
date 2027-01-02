# Verify a build

Start with the [build and demo commands](../README.md#development). The demo has no file transfer or real notifications.
Use an account and channel authorized for testing. Never embed a real token in a fixture, APK, test script or shell command.
A test bot may be able to read unrelated channels. Don't dump its event stream, authorization headers or post bodies into logs.

## Android regressions

[The emulator test](../tests/android-smoke.ts) resets the offline demo, including its drafts and local history.
Use a disposable emulator with no real accounts. Only the draft check should restart the app:

- Force-stop with a draft, reopen General and bring up the software keyboard.
  The test checks the composer and Send button against Android's keyboard inset, then taps Send with the keyboard open.
  A covered button can still be present in the UI hierarchy. If the inset is missing, enable the docked on-screen keyboard.
- Search for the sent message to exercise FTS5, then remove the demo through Settings.
  The test checks that the app process stays alive through removal, reopening and searching the fresh database.
  A force-stop here would bypass the close path. Expo SQLite 55's default statement sweep caused a crash in `exsqlite3_finalize`.
  Check `adb logcat -b crash` and the [storage option](../src/features/storage/index.ts).

## Notification shade

With only a disposable, unlocked Android 16 emulator connected, run the native instrumentation tests from the
generated `android/` directory after [building the APK](../README.md#development):

```bash
./gradlew :pi-background:connectedDebugAndroidTest
```

The test package grants itself notification permission, posts a synthetic message and uses Android's actual
notification shade to expand and collapse it. It also checks hidden previews, lock-screen redaction and tap intent retention.
No Mattermost credentials, server or live push delivery are involved. Run the manual locked-phone check below for real delivery.

## Message actions

Run `bun run test:actions` with the same disposable emulator on demo Home or sign-in.
The check uses the two seeded General posts. It compares the margins of adjacent messages in a screenshot while the menu
is open and after dismissal, including a hold with the keyboard up.
It also checks the native Android selection toolbar and the separate actions button.
Use `bun run test:android` first if the demo needs resetting.

On a phone, check the long-press haptic with system touch feedback enabled.
Try a short tap, then a slow drag over text. Neither should open the menu.
Check that links, reactions and horizontal scrolling inside code blocks still work.

## Scrolling regressions

`bun run test:scroll` runs the smoke test above first, then drives [Scroll Lab](../tests/android-scroll.ts).
Start with only the offline demo or a fresh install. Like the smoke test, this resets the demo.
Use a portrait emulator with the software keyboard enabled.

- Check the bottom of the final tall row, including reactions, on first load and after growing and shrinking it.
- Grow a draft, drag the timeline with the keyboard up and verify that the same text moves without losing focus.
- Leave while reading history and reopen at latest. Open a long thread and return to the same position in its parent.
- In the long thread, watch an earlier line during two 60-edit bursts, first with a sliver of the last reply visible,
  then with that reply entirely offscreen. Check that Latest shows the final update both times.
  The test [samples the rendered text](../tests/streaming-edits.ts) during each burst.
  Checking only the final bounds misses a jump that snaps back on the next frame.
- While reading, change the newest row's height and add a new post. The reader stays anchored and only the new post counts.
- Fling through automatically loaded history, jump to Latest, receive another post and open a distant search result.
- Verify a long post's heading and table cells in the collapsed preview and after expansion.
  Edit it through a demo reaction and scroll to its last paragraph without paging.
  Check that toggling at the start or end preserves that edge.

For the reasoning behind the checks see [timeline scrolling](references/timeline-scrolling.md).

## Code blocks and tables

Run [`bun run test:blocks`](../tests/android-blocks.ts) on a portrait emulator with only the offline demo.
The test adds two messages to Scroll Lab through the Android share sheet. Use `bun run test:android` to reset them.

- Hold briefly before dragging sideways inside an expanded message. A quick swipe alone can miss a gesture conflict.
  The test checks the visible code pixels and the position of a table header, not just the presence of clipped text.
- Toggle Wrap, open full screen and change Wrap again. Check both Android Back and the exit button.
  The original inline controls should return at the same position with their previous state.
- Open a shortened code sample full screen. Scroll vertically and confirm that the toolbar stays in place.

## Manual device checks

- Switch between light and dark themes while Home is visible. Unread conversations should have a tinted row and a count.
  Open one, go back and check that the tint clears. Mentions keep their separate @ badge.
  Compare Threads, Saved and pins with the open post: compact labels show text, not raw Markdown syntax.

- Open a thread in Release. Confirm code scrolls horizontally, and enlarge the font in Settings before trying again.
- With a real account, reopen a partly cached conversation while the server is slow.
  Drag while an update is in flight. Check that arriving edits don't interrupt the gesture.
  Try a link to a reply, a saved message, the unread divider, and Back after opening an image.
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
- `bun run test:android` drives the installed app through the [Android regressions](#android-regressions).
  None of the commands needs a real account. A green run doesn't prove your server settings or phone power policy work.

## Investigating a failure

- An expired login can be renewed on the same server and user without removing local drafts.
- If messages are stale, check the conversation's history fetch and socket reconnect separately.
  Only successfully synchronized views can send read receipts. Saved and pinned posts don't advance the channel paging boundary.
- If messages arrive in the app but alerts don't, check both the service status and Android's New messages category.
  Notification delivery and local message synchronization are separate.
  See the [service limitations](../modules/pi-background/README.md).
