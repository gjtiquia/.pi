import type { SQLiteDatabase } from 'expo-sqlite';
import { conversationKey, type Draft, type Message, type Post, type Target, type Upload } from '../../model';
import { HttpError, type Transport } from '../../transport';

const PARALLEL_CONVERSATIONS = 3;
const UNCERTAIN = 'Check the conversation before retrying. This message may already have been sent.';
const REVOKED = 'You no longer have access to this channel.';

type Item = {
  id: string; channel: string; root: string; created: number; message: string;
  uploads: string; files: string; progress: number | null;
  state: 'queued' | 'uploading' | 'posting' | 'failed' | 'uncertain'; error: string | null;
};

export function createOutbox(db: SQLiteDatabase, userId: string, transport: Transport,
  changed: () => void, canAccess: (channel: string) => boolean, merge: (posts: Post[]) => void) {
  // The durable operation is also the optimistic row. Sequence, not the device clock, determines send order.
  db.execSync(`
    CREATE TABLE IF NOT EXISTS outbox (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, root TEXT NOT NULL,
      created INTEGER NOT NULL, message TEXT NOT NULL, uploads TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]',
      progress REAL, state TEXT NOT NULL DEFAULT 'queued', error TEXT
    );
    CREATE INDEX IF NOT EXISTS conversation ON outbox(channel, root, seq);
    CREATE INDEX IF NOT EXISTS ready ON outbox(state, seq);
  `);
  const active = new Map<string, Item>();
  let online = false;
  let scheduled = false;
  let closed = false;

  // Uploads can resume from the last committed file ID. A lost POST response is never safe to replay.
  const recovery = db.runSync(`UPDATE outbox SET
    state = CASE state WHEN 'posting' THEN 'uncertain' ELSE 'queued' END,
    error = CASE state WHEN 'posting' THEN ? END
    WHERE state IN ('uploading', 'posting')`, UNCERTAIN);
  if (recovery.changes) queueMicrotask(() => { if (!closed) changed(); });

  function messages(target: Target, limit: number): Message[] {
    const items = db.getAllSync<Item>('SELECT * FROM outbox WHERE channel = ? AND root = ? ORDER BY seq DESC LIMIT ?',
      target.channelId, target.rootId ?? '', limit);
    return items.reverse().map(item => ({
      id: item.id, pending_post_id: item.id, channel_id: item.channel, root_id: item.root, user_id: userId,
      message: item.message, create_at: item.created, update_at: item.created,
      delivery: item.state === 'uploading' || item.state === 'posting' ? 'sending' : item.state,
      error: item.error ?? undefined, uploads: JSON.parse(item.uploads), file_ids: JSON.parse(item.files),
      progress: item.progress ?? undefined,
    }));
  }

  function queue(target: Target, draft: Draft) {
    if (closed || !canAccess(target.channelId)) throw new Error(REVOKED);
    db.withTransactionSync(() => {
      db.runSync(`INSERT INTO outbox (id, channel, root, created, message, uploads)
        VALUES ('local-' || lower(hex(randomblob(16))), ?, ?, ?, ?, ?)`,
        target.channelId, target.rootId ?? '', Date.now(), draft.text, JSON.stringify(draft.uploads));
      db.runSync('DELETE FROM kv WHERE key = ?', `draft:${conversationKey(target)}`);
    });
    changed();
    schedule();
  }

  function schedule() {
    if (closed || !online || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      while (!closed && online && active.size < PARALLEL_CONVERSATIONS) {
        // A failed or uncertain head blocks its own conversation, not other channels or threads.
        const next = db.getFirstSync<Item>(`SELECT * FROM outbox AS item WHERE state = 'queued'
          AND NOT EXISTS (SELECT 1 FROM outbox AS older
            WHERE older.channel = item.channel AND older.root = item.root AND older.seq < item.seq)
          ORDER BY seq LIMIT 1`);
        if (!next) break;
        active.set(next.id, next);
        void sendAsync(next);
      }
    });
  }

  async function sendAsync(item: Item) {
    const { id, channel, root } = item;
    const current = () => active.get(id) === item;
    let attempted = false;
    try {
      const uploads: Upload[] = JSON.parse(item.uploads);
      const files: string[] = JSON.parse(item.files);
      if (files.length < uploads.length) {
        db.runSync("UPDATE outbox SET state = 'uploading', progress = ? WHERE id = ?", files.length / uploads.length, id);
        changed();
      }
      while (current() && online && files.length < uploads.length) {
        const index = files.length;
        const fileId = await transport.uploadAsync(channel, uploads[index], ratio => {
          if (!current() || files.length !== index || !Number.isFinite(ratio)) return;
          const progress = (index + Math.max(0, Math.min(1, ratio))) / uploads.length;
          db.runSync('UPDATE outbox SET progress = ? WHERE id = ?', progress, id);
          changed();
        });
        if (!current()) return;
        if (!fileId) throw new Error('Missing uploaded file ID.');
        files.push(fileId);
        db.runSync('UPDATE outbox SET files = ?, progress = ? WHERE id = ?', JSON.stringify(files), files.length / uploads.length, id);
        changed();
      }
      if (!current()) return;
      if (!online) {
        db.runSync("UPDATE outbox SET state = 'queued' WHERE id = ?", id);
        changed();
        return;
      }

      // Commit the crash marker before dispatch. No async gap between checking ownership and starting the request.
      db.runSync("UPDATE outbox SET state = 'posting' WHERE id = ?", id);
      attempted = true;
      const response = transport.createAsync({
        channel_id: channel, root_id: root, pending_post_id: id, message: item.message, file_ids: files,
      });
      if (current()) changed();
      const post = await response;
      if (!current()) return;
      if (!post?.id || post.channel_id !== channel || (post.root_id ?? '') !== root || post.user_id !== userId
        || (post.pending_post_id && post.pending_post_id !== id)) {
        throw new Error('Unexpected create response.');
      }
      // Mattermost may omit pending_post_id in the response. The request itself identifies this operation.
      merge([{ ...post, pending_post_id: id }]);
    } catch (error) {
      if (!current()) return;
      const rejected = error instanceof HttpError && error.status >= 400 && error.status < 500
        && error.status !== 408 && error.status !== 409;
      const uncertain = attempted && !rejected;
      const failure = attempted ? 'Mattermost rejected this message.' : 'Could not upload the attachment.';
      db.runSync('UPDATE outbox SET state = ?, error = ? WHERE id = ?',
        uncertain ? 'uncertain' : 'failed', uncertain ? UNCERTAIN : failure, id);
      changed();
    } finally {
      if (current()) active.delete(id);
      schedule();
    }
  }

  return {
    messages,
    queue,
    pendingCount: () => db.getFirstSync<{ count: number }>('SELECT count(*) AS count FROM outbox')!.count,
    editPending(id: string, text: string) {
      if (closed) return;
      const pending = db.runSync("UPDATE outbox SET message = ? WHERE id = ? AND state IN ('queued','failed')", text, id);
      if (!pending.changes) throw new Error('This message is no longer editable in the outbox.');
      changed();
    },
    retry(id: string) {
      if (closed) return;
      const row = db.getFirstSync<{ channel: string }>('SELECT channel FROM outbox WHERE id = ?', id);
      if (!row || !canAccess(row.channel)) return;
      if (db.runSync(`UPDATE outbox SET state = 'queued', error = NULL
        WHERE id = ? AND state IN ('failed','uncertain')`, id).changes) changed();
      schedule();
    },
    cancel(id: string) {
      if (closed) return;
      if (db.runSync("DELETE FROM outbox WHERE id = ? AND state NOT IN ('posting','uploading')", id).changes) {
        changed();
        schedule();
      }
    },
    // Called within the same SQLite transaction as the canonical post write.
    confirm(post: Post) {
      const id = post.pending_post_id!;
      const item = db.getFirstSync<Pick<Item, 'uploads' | 'files'>>(
        'SELECT uploads, files FROM outbox WHERE id = ? AND channel = ? AND root = ?', id, post.channel_id, post.root_id ?? '');
      if (!item) return false;

      // Mattermost can save the text while dropping attachments. Match by uploaded ID, not name or response order.
      const uploads: Upload[] = JSON.parse(item.uploads);
      const files: string[] = JSON.parse(item.files);
      const attached = new Set(post.file_ids ?? []);
      for (const file of post.metadata?.files ?? []) attached.add(file.id);
      const missing = uploads.filter((_, index) => !attached.has(files[index]));
      if (!missing.length) {
        db.runSync('DELETE FROM outbox WHERE id = ?', id);
        return true;
      }

      // Keep the queue position but allocate a new intent, immune to late acknowledgements of the original post.
      db.runSync(`UPDATE outbox SET id = 'local-' || lower(hex(randomblob(16))), message = '', uploads = ?,
        files = '[]', progress = NULL, state = 'failed', error = ? WHERE id = ?`,
        JSON.stringify(missing), 'Attachments not confirmed. Retry to send just these files.', id);
      return true;
    },
    confirmed(ids: string[]) {
      if (!ids.length) return;
      for (const id of ids) active.delete(id);
      schedule();
    },
    revokeMissing(channels: string) {
      db.runSync(`UPDATE outbox SET
        state = CASE WHEN state IN ('posting','uncertain') THEN 'uncertain' ELSE 'failed' END, error = ?
        WHERE channel NOT IN (SELECT value FROM json_each(?))`, REVOKED, channels);
    },
    stopRevoked() {
      for (const [id, item] of active) if (!canAccess(item.channel)) active.delete(id);
      schedule();
    },
    setOnline(enabled: boolean) {
      online = enabled;
      schedule();
    },
    stop() {
      closed = true;
      active.clear();
    },
  };
}
