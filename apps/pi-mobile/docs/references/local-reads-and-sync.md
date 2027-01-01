# Local reads and sync

## Keep the database between the UI and transport

- [Android's offline-first guide](https://developer.android.com/topic/architecture/data-layer/offline-first#local-data)
  treats local storage as the exclusive read source for higher layers, and
  [distinguishes lazy writes](https://developer.android.com/topic/architecture/data-layer/offline-first#lazy_writes)
  (persist locally, then queue) from queued analytics-style writes. Chat needs the former.
  SQLite can be authoritative for what the screen renders while Mattermost remains authoritative for confirmed shared state.
- Mattermost Mobile (code) uses a [WatermelonDB SQLite adapter per server](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/database/manager/index.ts#L140-L179),
  with an in-memory exception for its zero-persistence mode. Borrow scoping, not the ORM.
  [Expo's local-first guide](https://docs.expo.dev/guides/local-first/#sqlite) explicitly treats SQLite as persistence, not a sync engine.
  [Expo SQLite's transaction docs](https://docs.expo.dev/versions/latest/sdk/sqlite/#executing-queries-within-an-async-transaction)
  warn that unrelated queries on the same connection can slip into `withTransactionAsync`.
  Choose a serialized write boundary or the exclusive transaction API deliberately.
  The latter uses a separate connection, so verify required connection settings.
- Stream Chat (SDK documentation) [opens on SQLite, persists offline operations, and fetches missed events on reconnect](https://getstream.io/chat/docs/sdk/react-native/state/offline-support/offline-support/).
  It documents a bounded sync with a visible-channel refresh fallback, as well as limits for threads and unfinished uploads.
  It also documents a schema reset that loses pending tasks. Borrow the bounded catch-up idea, not the destructive migration or Stream's backend contract.

## Know when the socket has a gap

- Mattermost Mobile (code) [sends a connection ID and sequence when reliable WebSockets are enabled](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/client/websocket/index.ts#L118-L129).
  [A changed `hello` ID or sequence gap](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/client/websocket/index.ts#L328-L370)
  leads to resync or reconnect, depending on the case. The
  [reconnect path refreshes the mounted channel or relevant thread](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/actions/websocket/index.ts#L182-L216).
  Don't equate “socket open” with “caught up.”
- Slack (engineering report) [replaced shared C++ with platform-local DataProviders and shared conformance cases](https://slack.engineering/client-consistency-at-slack-beyond-libslack/).
  DataProviders covered related data (people, channels and custom emoji), not just messages. JSON input/output cases kept tricky rules consistent
  without a shared runtime. For one Expo client, the takeaway is a single ingestion boundary and reusable fixtures, not a shared native library.
- Discord (engineering report) [measured chat and channel lists on low-end Android](https://discord.com/blog/supercharging-discord-mobile-our-journey-to-a-faster-app).
  It moved rarely used row elements to lazy inflation and found blanking bad enough to switch one list off FlashList while keeping it for other lists.
  Use the workload and device class to choose a list; this report is not a verdict on all FlashList versions.

## For Pi Mobile

- Open from SQLite without waiting for REST or WebSocket. Feed REST pages, socket events and send acknowledgments through the same persistence boundary.
  Scope data and cursors to account/server; apply events and advance any durable checkpoint together.
- On resume or a known gap, catch up with supported Mattermost APIs and prioritize the open view.
  Deduplicate overlaps by canonical post ID, handle edits/deletes, and don't let a late fetch overwrite a newer event or discard pending sends.
  Never wipe the outbox as a side effect of rebuilding a read cache.
- Exercise a cached cold launch in airplane mode, interrupted catch-up, duplicate/out-of-order inputs, and a schema upgrade with queued sends.
  On low-end Android hardware, measure time to usable cached chat and scroll blanking with long channels and mixed media before replacing a list.
