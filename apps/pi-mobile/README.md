# Pi Mobile

An Android client for everyday Mattermost conversations. Use the web or official client for administration and rare workflows.

Install `dist/pi-mobile.apk` on an ARM64 Android device. No Metro server or Expo Go needed.
Choose **Explore the offline demo** for a workspace that never connects to a server.
Try Release for a thread, table and code sample, or Scroll Lab for a long conversation.
In Scroll Lab, toggle 👀 to simulate a new post or 🚀 to expand or shrink the latest post.
Inside the thread on Entry 148, tap 🚀 on a reply to simulate 60 edits to the last reply.

## Connect

1. Enter the server address, for example `https://mattermost.onetoten.tech`, without a team or channel suffix.
   Use your own login and optional MFA code, or a personal access token. Browser SSO isn't implemented.
2. Choose whether to stay connected in the background. You can skip this and change it in Settings later.
3. Tap the workspace name to switch teams, add a server or switch accounts.
   Only the selected account syncs, sends queued posts and listens for alerts.
4. Use a conversation's `…` for favorites, mute or mobile notification preferences.
   These preferences change on Mattermost. Choose All messages for a channel where you want every new post.
5. Hold a message or tap its `…` to open actions. The highlight shows which post you're acting on.
   Choose Copy message text for the whole post, or Select text and hold a word to copy a smaller selection.
   Choose an attachment to preview, download privately or share. Sharing into the app creates a draft, not a sent post.

## Reading a conversation

Opening a channel or thread from Home starts at the bottom. Search results, pins and in-app permalinks target a specific post.
While reading history, you can keep typing and scroll without closing the keyboard. Android Back dismisses the keyboard first.
Older pages load as you approach them. New posts show a count on Latest instead of taking you away from what you're reading.
Edits below your reading position are saved immediately but can wait to render until you scroll back to them.
Tap Latest to follow again. Returning from a thread keeps the channel where you left it.

Tap Expand message to read a long post inline. Edits keep it open. Collapse it from the top or bottom.
Exceptionally large or complex messages use continuous plain text instead of building an unbounded Markdown view.

Swipe sideways inside wide code blocks and tables. Hold the surrounding message or tap `…` for message actions.
Wrap starts off for code and on for table cells. Turning it off lets columns grow to fit their contents.
Tap the expand icon to read the entire block full screen, even if the code preview is shortened.
Use the shrink icon or Android Back to return. Changes to Wrap in full screen don't change the inline view.

## What works offline

- Previously downloaded messages, files and drafts remain available locally. Opening a conversation fetches recent history.
  Use Load older messages to cache earlier pages. Device search covers cached text, not the complete server archive.
- Text, replies and attachments go into the outbox first. Opening the app after reconnecting resumes queued work.
  A live background connection can also wake delivery while the JS runtime is available.
- A failed or uncertain message holds up later messages in the same conversation. Other conversations can continue.
  If delivery is unconfirmed, check the thread before choosing Retry. A lost response doesn't prove the server rejected the post.
- Edits to published messages, reactions, pins and account preferences require a connection.
  A missed deletion may remain cached until the relevant history syncs again.
- Session credentials use Android-backed secure storage.
  SQLite history and attachments are in the app sandbox, not separately encrypted.
  Sign out in Settings to clear that account's local data, **including unsent messages**. Revoke tokens on the server separately.

## Alerts

In Settings, turn on Stay connected, grant notification permission and allow background battery use.
Check both permission indicators and the background service status after returning from Android settings.
The quiet connection notification is separate from the New messages notification category.

Show message previews is off by default. When enabled, expand a message notification in the Android shade to read more.
Android limits how many lines fit. Tap the alert to open that post. When previews are off, even expanded alerts stay generic.

This is a [direct connection](modules/pi-background/README.md), not Firebase, Gotify or Mattermost's push gateway.
It can miss alerts while unreachable. Reopen the app after a force-stop, process death or reboot.
Keep the official client installed if missing an alert would be costly.

## Development

From `apps/pi-mobile/`, use Bun, Node 22 or 24, JDK 17, and an Android SDK with Platform 36 and Build Tools 36.0.0.
Set `JAVA_HOME` and `ANDROID_HOME`. Gradle may also install NDK and CMake components under accepted SDK licenses.

```bash
bun install --frozen-lockfile

# TypeScript, lint and fast tests. No account, network or emulator required after install.
bun run check

# Development build with Metro. Use a different emulator from your signed personal build.
bun run android

# Native tests, release build, personal signing and signature verification
bun run apk
```

Install only `dist/pi-mobile.apk`, not the intermediate APK under `android/` signed with the template debug key.
The first build generates a private signing identity under `.signing/`. Back up that directory privately for future updates.
Never commit or share it. Android won't install an update signed with a different key over your existing app.

## Distribute to a private Google Drive folder

1. Set up a Google Drive remote with `rclone config` and check its name with `rclone listremotes --type drive`.
   Keep rclone's config outside this checkout. It contains credentials. Do not put tokens in the app or in Expo variables.
2. Create the Git-ignored `distribution.local.json` beside `package.json`. Replace `my-drive` with your remote name:

   ```json
   { "destination": "my-drive:pi-mobile" }
   ```

   Use a private folder. Uploaded files inherit Drive permissions. The command doesn't create a public link.
3. Run `bun run distribute` from a clean checkout with your existing signing identity.
   For a brand-new app only, run `bun run apk` once first to generate a key. For an existing app, restore the original key.

The command runs the same checks and signed build as `bun run apk`. It checks the Git revision again before uploading.
It uploads `builds/pi-mobile-YYYYMMDD-HHmm-<commit>.apk` first, verifies SHA-256, then updates `pi-mobile-latest.apk`,
verifies it and prints the Drive URL. Only the APK is uploaded. An existing archive cannot be overwritten.
If you rebuild the same revision twice in one minute, wait until the next minute to distribute again.

Settings shows the version, local build time, short commit and Android version code (Unix seconds).
Local builds can show `dirty` or `local`; they are never published by `distribute`.
To roll back without clearing data, build the older source again so Android gets a higher version code.

## Emulator checks

```bash
# Optional: use a disposable emulator with a docked software keyboard and no real accounts.
# Start unlocked at sign-in or demo Home. The test removes and recreates the demo.
adb devices
export ANDROID_SERIAL=emulator-5554
adb install --no-incremental -r dist/pi-mobile.apk
bun run test:android

# Hold gestures, row highlights and native text selection
bun run test:actions

# Run the same reset and smoke checks followed by the scrolling regressions
bun run test:scroll

# Test horizontal gestures, wrapping, and full-screen reading with demo posts
bun run test:blocks
```

For remaining checks see [verification](docs/verification.md).
For design tradeoffs see [engineering references](docs/references/README.md).
