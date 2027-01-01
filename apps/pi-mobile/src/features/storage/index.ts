import { deleteDatabaseSync, openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import type { Account, Post } from '../../model';
import type { LocalStore } from '../../persistence';
import type { Transport } from '../../transport';
import { createOutbox } from './outbox';

const sessions = new Map<string, LocalStore>();
const databaseName = (id: string) => `pi-mobile-${id}.db`;

function openDatabase(name: string) {
  // FTS5 owns prepared statements internally. Expo 55's default Android sweep finalizes
  // those twice on close (native SIGABRT). Use auto-finalizing query helpers throughout.
  return openDatabaseSync(name, { finalizeUnusedStatementsBeforeClosing: false });
}

export function openStore(account: Account, transport: Transport, changed: () => void): LocalStore {
  // Never run restart recovery alongside an older worker for the same account.
  sessions.get(account.id)?.close();
  const db = openDatabase(databaseName(account.id));
  try {
    const store = initialize(db, account, transport, changed);
    sessions.set(account.id, store);
    return store;
  } catch (error) {
    db.closeSync();
    throw error;
  }
}

export function eraseStore(accountId: string): void {
  const store = sessions.get(accountId);
  const name = databaseName(accountId);
  // Expo throws on deleting an absent file, e.g. an interrupted first sign-in.
  if (store) store.close();
  else openDatabase(name).closeSync();
  deleteDatabaseSync(name);
}

type StoredPost = { data: string };
const decode = (row: StoredPost): Post => JSON.parse(row.data);

function initialize(db: SQLiteDatabase, account: Account, transport: Transport, changed: () => void): LocalStore {
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS access (id INTEGER PRIMARY KEY, channels TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS posts (
      rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, channel TEXT NOT NULL, root TEXT NOT NULL,
      created INTEGER NOT NULL, modified INTEGER NOT NULL, pinned INTEGER NOT NULL, data TEXT
    );
    CREATE INDEX IF NOT EXISTS timeline ON posts(channel, root, created, id) WHERE data IS NOT NULL;
    CREATE INDEX IF NOT EXISTS pinned ON posts(channel, created, id) WHERE pinned = 1 AND data IS NOT NULL;
    CREATE TABLE IF NOT EXISTS history (
      channel TEXT PRIMARY KEY, oldest INTEGER NOT NULL, newest INTEGER NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(message, prefix='2 3');
    CREATE TRIGGER IF NOT EXISTS index_post AFTER INSERT ON posts WHEN new.data IS NOT NULL BEGIN
      INSERT INTO search(rowid, message) VALUES (new.rowid, json_extract(new.data, '$.message'));
    END;
    CREATE TRIGGER IF NOT EXISTS reindex_post AFTER UPDATE ON posts
    WHEN json_extract(old.data, '$.message') IS NOT json_extract(new.data, '$.message') BEGIN
      DELETE FROM search WHERE rowid = old.rowid;
      INSERT INTO search(rowid, message) SELECT new.rowid, json_extract(new.data, '$.message') WHERE new.data IS NOT NULL;
    END;
    CREATE TRIGGER IF NOT EXISTS remove_post AFTER DELETE ON posts BEGIN
      DELETE FROM search WHERE rowid = old.rowid;
    END;
  `);

  const access = db.getFirstSync<{ channels: string }>('SELECT channels FROM access WHERE id = 1');
  let allowed = access ? new Set<string>(JSON.parse(access.channels)) : undefined;
  const canAccess = (channel: string) => !allowed || allowed.has(channel);
  let closed = false;
  const outbox = createOutbox(db, account.user.id, transport, changed, canAccess, merge);

  function merge(posts: Post[]) {
    if (closed || !posts.length) return;
    const confirmed: string[] = [];
    db.withTransactionSync(() => {
      for (const post of posts) {
        if (post.pending_post_id && post.user_id === account.user.id && outbox.confirm(post)) {
          confirmed.push(post.pending_post_id);
        }
        if (!canAccess(post.channel_id)) continue;

        // A null payload is a permanent tombstone: late pages cannot restore deleted content.
        db.runSync(`INSERT INTO posts (id, channel, root, created, modified, pinned, data) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET modified = excluded.modified, pinned = excluded.pinned, data = excluded.data
          WHERE posts.data IS NOT NULL AND posts.data IS NOT excluded.data
            AND (excluded.data IS NULL OR excluded.modified >= posts.modified)`,
          post.id, post.channel_id, post.root_id ?? '', post.create_at, post.update_at, post.is_pinned ? 1 : 0,
          post.delete_at ? null : JSON.stringify(post));
      }
    });
    outbox.confirmed(confirmed);
    changed();
  }

  function mergeChannelPage(channelId: string, posts: Post[], before?: string) {
    if (closed || !canAccess(channelId)) return;
    const roots = posts.filter(post => post.channel_id === channelId && !post.root_id && !post.delete_at);
    merge(posts);
    if (!roots.length) return;
    const previous = db.getFirstSync<{ oldest: number; newest: number }>(
      'SELECT oldest, newest FROM history WHERE channel = ?', channelId);
    let oldest = Math.min(...roots.map(post => post.create_at));
    let newest = Math.max(...roots.map(post => post.create_at));
    if (previous) {
      // A fresh page may skip a large gap. Only extend the range on overlap or an adjacent older page.
      const anchor = before ? post(before) : undefined;
      const adjacent = anchor?.channel_id === channelId && anchor.create_at >= previous.oldest && anchor.create_at <= previous.newest;
      if (before && !adjacent) return;
      if (adjacent || (oldest <= previous.newest && newest >= previous.oldest)) {
        oldest = Math.min(previous.oldest, oldest);
        newest = Math.max(previous.newest, newest);
      } else if (newest < previous.oldest) return;
    }
    db.runSync('INSERT OR REPLACE INTO history VALUES (?, ?, ?)', channelId, oldest, newest);
    changed();
  }

  function beginThreadSync(channelId: string, rootId: string) {
    const known = db.getAllSync<{ id: string; modified: number }>(
      'SELECT id, modified FROM posts WHERE channel = ? AND root = ? AND data IS NOT NULL', channelId, rootId);
    return (posts: Post[]) => {
      if (closed || !canAccess(channelId)) return;
      if (!posts.some(post => post.id === rootId && post.channel_id === channelId)) throw new Error('Incomplete thread.');
      const present = new Set(posts.map(post => post.id));
      // Deleted replies are omitted from a complete thread response. Evict the missing rows and their FTS entries.
      db.withTransactionSync(() => {
        for (const row of known) {
          if (!present.has(row.id)) db.runSync('UPDATE posts SET data = NULL WHERE id = ? AND modified = ?', row.id, row.modified);
        }
      });
      merge(posts);
    };
  }

  function post(id: string) {
    const row = db.getFirstSync<StoredPost>('SELECT data FROM posts WHERE id = ? AND data IS NOT NULL', id);
    return row ? decode(row) : undefined;
  }

  return {
    read(key, fallback) {
      const row = db.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
      return row ? JSON.parse(row.value) : fallback;
    },
    put(key, value) {
      if (!closed) db.runSync('INSERT OR REPLACE INTO kv VALUES (?, ?)', key, JSON.stringify(value));
    },
    merge,
    mergeChannelPage,
    beginThreadSync,
    post,
    posts(ids) {
      if (!ids.length) return [];
      return db.getAllSync<StoredPost>(`SELECT data FROM posts
        WHERE id IN (SELECT value FROM json_each(?)) AND data IS NOT NULL`, JSON.stringify(ids)).map(decode);
    },
    messages(target, limit, retainFrom) {
      if (!Number.isSafeInteger(limit) || limit <= 0) return [];
      const { channelId, rootId } = target;
      if (retainFrom) {
        const newer = db.getFirstSync<{ count: number }>(`SELECT count(*) AS count FROM posts
          WHERE channel = ? AND root = ? AND data IS NOT NULL AND (created, id) >
          (SELECT created, id FROM posts WHERE id = ? AND channel = ? AND root = ? AND data IS NOT NULL)`,
        channelId, rootId ?? '', retainFrom, channelId, rootId ?? '');
        limit += newer?.count ?? 0;
      }
      const pending = outbox.messages(target, limit);
      const rows = db.getAllSync<StoredPost>(`SELECT data FROM posts WHERE channel = ? AND root = ? AND data IS NOT NULL
        AND created >= CASE WHEN ? = '' THEN coalesce((SELECT oldest FROM history WHERE channel = ?), 0) ELSE 0 END
        ORDER BY created DESC, id DESC LIMIT ?`, channelId, rootId ?? '', rootId ?? '', channelId, limit - pending.length);
      const history = [...rows.reverse().map(decode), ...pending];
      if (pending.length) history.sort((a, b) => a.create_at - b.create_at);
      const root = rootId ? post(rootId) : undefined;
      if (root && root.channel_id === channelId) history.unshift(root);
      return history;
    },
    search(query) {
      // Quote input as a literal FTS phrase with a prefix on the word still being typed.
      const phrase = query.replaceAll('\0', ' ').trim().replaceAll('"', '""');
      if (!phrase) return [];
      return db.getAllSync<StoredPost>(`SELECT data FROM search JOIN posts ON posts.rowid = search.rowid
        WHERE search MATCH ? ORDER BY created DESC, id DESC LIMIT 100`, `"${phrase}"*`).map(decode);
    },
    pins(channelId) {
      return db.getAllSync<StoredPost>(`SELECT data FROM posts WHERE channel = ? AND pinned = 1 AND data IS NOT NULL
        ORDER BY created DESC, id DESC LIMIT 100`, channelId).map(decode);
    },
    restrictTo(channelIds) {
      if (closed) return;
      const next = new Set(channelIds);
      if (allowed && next.size === allowed.size && channelIds.every(canAccess)) return;

      const channels = JSON.stringify(channelIds);
      db.withTransactionSync(() => {
        db.runSync('INSERT OR REPLACE INTO access VALUES (1, ?)', channels);
        db.runSync('DELETE FROM posts WHERE channel NOT IN (SELECT value FROM json_each(?))', channels);
        db.runSync('DELETE FROM history WHERE channel NOT IN (SELECT value FROM json_each(?))', channels);
        outbox.revokeMissing(channels);
      });
      allowed = next;
      outbox.stopRevoked();
      changed();
    },
    queue: outbox.queue,
    editPending: outbox.editPending,
    retry: outbox.retry,
    cancel: outbox.cancel,
    pendingCount: outbox.pendingCount,
    setOnline: outbox.setOnline,
    close() {
      if (closed) return;
      closed = true;
      outbox.stop();
      sessions.delete(account.id);
      db.closeSync();
    },
  };
}
