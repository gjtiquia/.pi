import type { Post, Reaction } from '../../model';
import type { Transport } from '../../transport';
import { native } from './http';

const CONNECT_TIMEOUT_MS = 12_000;
const HEARTBEAT_MS = 25_000;
const PONG_TIMEOUT_MS = 10_000;
const MAX_RETRY_MS = 30_000;
const postEvents = new Set(['posted', 'post_edited', 'post_deleted']);
const refreshEvents = new Set([
  'post_unread', 'channel_viewed', 'channel_member_updated', 'preferences_changed', 'preference_changed',
  'preferences_deleted', 'channel_created', 'channel_updated', 'channel_deleted', 'channel_restored',
  'direct_added', 'group_added', 'user_added', 'user_removed', 'user_updated', 'added_to_team',
  'leave_team', 'update_team', 'delete_team', 'thread_read_changed', 'thread_follow_changed', 'thread_updated',
]);

type NativeSocket = new (url: string, protocols: string[], options: { headers: Record<string, string> }) => WebSocket;

type Frame = {
  seq?: number; seq_reply?: number; event?: string; status?: string;
  data?: { post?: unknown; reaction?: unknown };
  error?: { status_code?: number };
};

function decode<T>(value: unknown): T | undefined {
  try {
    const object: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    return object && typeof object === 'object' && !Array.isArray(object) ? object as T : undefined;
  } catch {
    return undefined;
  }
}

export function createSocket(url: string, token: string, checkSessionAsync: () => Promise<unknown>) {
  const endpoint = `${url.replace(/^https:/, 'wss:')}/api/v4/websocket`;
  let closed = false;
  let expired = false;
  let active: { stop: () => void; expire: () => void } | undefined;

  const subscribe: Transport['subscribe'] = (status, update) => {
    active?.stop();
    if (closed || expired) {
      status(expired ? 'expired' : 'offline');
      return () => {};
    }

    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let reconnecting = false;
    let checkingSession = false;

    function disconnect() {
      clearTimeout(watchdog);
      clearTimeout(heartbeat);
      const previous = socket;
      socket = undefined;
      if (previous) {
        previous.onmessage = previous.onclose = previous.onerror = null;
        // Android can finish a pending upgrade after close() before OPEN.
        previous.onopen = () => previous.close();
        previous.close();
      }
    }

    function stop() {
      if (active !== subscription) return;
      active = undefined;
      clearTimeout(retry);
      disconnect();
    }

    const subscription = { stop, expire: () => { stop(); status('expired'); } };
    active = subscription;

    function failed() {
      if (active !== subscription) return;
      disconnect();
      reconnecting = true;
      const delay = Math.min(500 * 2 ** Math.min(failures++, 6), MAX_RETRY_MS);
      retry = setTimeout(connect, delay);
      // Some servers/proxies close an invalid session without a WebSocket error response.
      // A transient connection failure cannot expire a session; only a definite 401 can.
      if (!checkingSession) {
        checkingSession = true;
        void checkSessionAsync().catch(() => {}).finally(() => { checkingSession = false; });
      }
      status('offline');
    }

    function connect() {
      if (active !== subscription) return;
      status('connecting');
      if (active !== subscription) return;

      let ws: WebSocket;
      try {
        // Native upgrades may follow HTTP redirects. Do not send a token in a frame on
        // a native socket: the upgrade's Authorization header is bound to the origin.
        const NativeWebSocket = WebSocket as unknown as NativeSocket;
        ws = native ? new NativeWebSocket(endpoint, [], { headers: { Authorization: `Bearer ${token}` } })
          : new WebSocket(endpoint);
      } catch {
        failed();
        return;
      }

      socket = ws;
      let online = false;
      let nextSequence: number | undefined;
      let pingSequence = 1;
      let awaitingPong: number | undefined;
      const current = () => socket === ws && active === subscription;
      const fail = () => { if (current()) failed(); };

      function send(action: string, seq: number, data: Record<string, string> = {}) {
        try {
          ws.send(JSON.stringify({ action, seq, data }));
        } catch {
          fail();
        }
      }

      function schedulePing() {
        heartbeat = setTimeout(() => {
          if (!current()) return;
          awaitingPong = ++pingSequence;
          watchdog = setTimeout(fail, PONG_TIMEOUT_MS);
          send('ping', awaitingPong);
        }, HEARTBEAT_MS);
      }

      function authenticated() {
        if (online) return;
        online = true;
        clearTimeout(watchdog);
        failures = 0;
        schedulePing();
        status('online');
        // We reconnect with a fresh stream rather than accepting a possibly incomplete replay.
        if (current() && reconnecting) update({ type: 'refresh' });
      }

      watchdog = setTimeout(fail, CONNECT_TIMEOUT_MS);
      ws.onopen = () => { if (current() && !native) send('authentication_challenge', 1, { token }); };
      ws.onerror = fail;
      ws.onclose = fail;
      ws.onmessage = ({ data }) => {
        if (!current() || typeof data !== 'string') return;
        const frame = decode<Frame>(data);
        if (!frame) return;

        if (frame.seq_reply !== undefined) {
          if (frame.seq_reply !== awaitingPong && (online || frame.seq_reply !== 1 || native)) return;
          if (frame.status === 'FAIL' || frame.error) {
            if (frame.error?.status_code === 401) expire();
            else fail();
          } else if (frame.status === 'OK') {
            if (!online) authenticated();
            else {
              clearTimeout(watchdog);
              awaitingPong = undefined;
              schedulePing();
            }
          }
          return;
        }

        if (typeof frame.event !== 'string' || (!online && frame.event !== 'hello')) return;
        if (typeof frame.seq === 'number') {
          if (nextSequence !== undefined && frame.seq !== nextSequence) {
            fail();
            return;
          }
          nextSequence = frame.seq + 1;
        }
        if (frame.event === 'hello') {
          authenticated();
        } else if (postEvents.has(frame.event)) {
          const post = decode<Post>(frame.data?.post);
          if (typeof post?.id === 'string' && typeof post.channel_id === 'string') update({ type: 'post', post });
          else update({ type: 'refresh' });
        } else if (frame.event === 'reaction_added' || frame.event === 'reaction_removed') {
          const reaction = decode<Reaction>(frame.data?.reaction);
          if (typeof reaction?.post_id === 'string' && typeof reaction.user_id === 'string' &&
              typeof reaction.emoji_name === 'string') {
            update({ type: 'reaction', reaction, removed: frame.event === 'reaction_removed' });
          } else update({ type: 'refresh' });
        } else if (refreshEvents.has(frame.event)) {
          update({ type: 'refresh' });
        }
      };
    }

    connect();
    return stop;
  };

  function expire() {
    if (expired || closed) return;
    expired = true;
    active?.expire();
  }

  return { subscribe, expire, close() { closed = true; active?.stop(); } };
}
