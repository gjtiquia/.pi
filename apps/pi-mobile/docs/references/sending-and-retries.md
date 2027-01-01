# Sending and retries

## What Mattermost can confirm

- Verified in Mattermost Mobile: [`createPost`](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/actions/remote/post.ts#L88-L237)
  reuses a supplied `pending_post_id` or generates one, writes a temporary row under that ID before POST, and marks most failures on that row.
  The [`posted` handler](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/actions/websocket/posts.ts#L61-L83)
  checks for an existing pending or canonical row and returns early; the
  [post persistence handler](https://github.com/mattermost/mattermost-mobile/blob/7360fcf7bf29e174c8d5f70ebe9f26440f2af81a/app/database/operator/server_data_operator/handlers/post.ts#L562-L583)
  schedules a matching temporary row for deletion when it processes a canonical post. This send path is an optimistic echo, not proof of durable automatic replay.
- Verified in Mattermost Server: [`deduplicateCreatePost`](https://github.com/mattermost/mattermost/blob/6847329b15c5ab3e3ff9f829a679d6cdb3ea2820/server/channels/app/post.go#L124-L171)
  can return an authorized existing post from a cached ID mapping, or an error while the first request is still being saved.
  The [TTL is 30 seconds in this revision](https://github.com/mattermost/mattermost/blob/6847329b15c5ab3e3ff9f829a679d6cdb3ea2820/server/channels/app/post.go#L31);
  [ordinary post SQL reads and writes omit the pending ID](https://github.com/mattermost/mattermost/blob/6847329b15c5ab3e3ff9f829a679d6cdb3ea2820/server/channels/store/sqlstore/post_store.go#L84-L140).
  A lost response followed by a reconnect hours later is not covered by that cache. Do not assume a history fetch can correlate the post by pending ID.

## Which patterns transfer

- Signal Android (code): [`MessageSender`](https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/sms/MessageSender.java#L221-L258)
  inserts an outbox message; [`IndividualSendJobV2`](https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/jobs/IndividualSendJobV2.kt#L103-L136)
  serializes the message ID, sets a recipient-based queue and network constraint, and can depend on upload jobs.
  The [job controller persists the job before scheduling it](https://github.com/signalapp/Signal-Android/blob/c05596c69b6af86bd7383ff32c30090f6d80d0d2/app/src/main/java/org/thoughtcrime/securesms/jobmanager/JobController.java#L187-L197).
  Reference the stored payload from durable work rather than passing a live UI object; this is not a claim about Mattermost deduplication.
- Expensify App (code): [`PersistedRequests`](https://github.com/Expensify/App/blob/ee282ef2927141e072244979fb7673be345717b8/src/libs/actions/PersistedRequests.ts#L447-L511)
  reuses an ongoing request and records the handoff from queued to ongoing together for persistable requests.
  [`SequentialQueue`](https://github.com/Expensify/App/blob/ee282ef2927141e072244979fb7673be345717b8/src/libs/Network/SequentialQueue.ts#L650-L746)
  blocks a second runner and guards draining with a leader check for shared web tabs.
  The Android takeaway is one drain owner and recoverable in-flight work, not tab election or Expensify’s client-generated canonical IDs.
- Rocket.Chat RN (code): [`sendMessage` and `resendMessage`](https://github.com/RocketChat/Rocket.Chat.ReactNative/blob/a0a671ba46288c8e15c7624399f00b60f00675eb/app/lib/methods/sendMessage.ts#L17-L125)
  use a client-generated ID for the temporary row and the request, reuse it when resending, and don't downgrade a row already marked sent.
  That path records failure; automatic resends on reconnect are a separate [issue](https://github.com/RocketChat/Rocket.Chat.ReactNative/issues/4471)
  and [open PR](https://github.com/RocketChat/Rocket.Chat.ReactNative/pull/5435), not a shipped behavior established by those links.
- Telegram Android (code and protocol): [send request code](https://github.com/TelegramOrg/Telegram-Android/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/messenger/SendMessagesHelper.java#L5456-L5465)
  uses the message's existing `random_id` for the request, and
  [unsent recovery](https://github.com/TelegramOrg/Telegram-Android/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/messenger/SendMessagesHelper.java#L9165-L9198)
  works from stored messages. Telegram's [send API](https://core.telegram.org/method/messages.sendMessage) explicitly assigns deduplication to that ID.
  Borrow stable operation identity, not Telegram's server guarantee.
- Matrix (protocol): [transaction IDs](https://spec.matrix.org/v1.13/client-server-api/#transaction-identifiers)
  are scoped to a device and endpoint; a recognized retransmission returns the original result.
  [Local echo](https://spec.matrix.org/v1.13/client-server-api/#local-echo) uses `unsigned.transaction_id` to pair the server event with
  the optimistic row even when the event arrives before the HTTP response. This is the race to test, not a property of every chat protocol.
  The same spec recommends per-room send queues so a stalled send does not block unrelated rooms.
  Start with one drain owner; consider per-channel ordering if a stalled channel delays others.

## For Pi Mobile

- Commit the local echo and outbox item together before networking. Generate a collision-resistant pending ID once per send intent.
  Keep a stable UI identity, the persisted operation identity, and the canonical Mattermost post ID distinct in the design.
- Let HTTP success and a verified matching WebSocket echo converge on one transactional reconciliation path.
  Use the request's operation ID to match the response even if the body lacks a pending ID.
  Match socket echoes within the correct account and channel.
  A permission rejection, a send never attempted, and an attempted send with unknown outcome are different states.
  For the last case, reconcile first; if delivery cannot be established after the deduplication window, surface uncertainty
  rather than blindly replaying or matching by text. A client-only outbox does not make delivery exactly once.
- Test both echo/response orders and repeated events. Kill the process before the request, during flight, and after server commit
  but before local commit. Repeat the lost-response case after the cache window against the supported Mattermost version.
