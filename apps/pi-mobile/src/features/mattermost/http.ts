import { HttpError } from '../../transport';

const REQUEST_TIMEOUT_MS = 20_000;
export const native = globalThis.navigator?.product === 'ReactNative';

export function serverUrl(input: string) {
  const value = input.trim();
  const hasScheme = value.includes('://');
  const authority = value.replace(/^https:\/\//i, '').split('/')[0];
  if (!authority || /[\s\u0000-\u001f\u007f\\?#]/.test(value) || /[@%]/.test(authority) ||
      (hasScheme ? !/^https:\/\/[^/]/i.test(value) : /^(https?|wss?):/i.test(value))) {
    throw new Error('Enter a Mattermost HTTPS server address without credentials, query, or fragment.');
  }

  try {
    const url = new URL(hasScheme ? value : `https://${value}`);
    if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) {
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    }
  } catch {
    // Do not put the user-supplied address (which may contain credentials) in an error.
  }
  throw new Error('Enter a valid Mattermost HTTPS server address.');
}

export function pathSegment(value: string) {
  if (!value || value === '.' || value === '..' || /[/\\\u0000-\u001f]/.test(value)) {
    throw new Error('Invalid Mattermost path segment.');
  }
  return encodeURIComponent(value);
}

export function withQuery(path: string, query: Record<string, string | number | boolean | undefined>) {
  const entries = Object.entries(query)
    .flatMap(([key, value]) => value === undefined ? [] : [`${key}=${encodeURIComponent(value)}`]);
  return entries.length ? `${path}?${entries.join('&')}` : path;
}

export function requireToken(raw: string) {
  const token = raw.trim();
  if (!token || !/^[\x21-\x7e]+$/.test(token)) throw new Error('Invalid Mattermost session token.');
  return token;
}

export function assertOpen(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Mattermost transport is closed.');
}

export async function whileOpenAsync<T>(signal: AbortSignal | undefined, runAsync: () => Promise<T>, abort?: () => void) {
  assertOpen(signal);
  if (!signal) return runAsync();

  let onAbort!: () => void;
  const closed = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new Error('Mattermost transport is closed.'));
      abort?.();
    };
    signal.addEventListener('abort', onAbort);
  });

  try {
    const result = await Promise.race([closed, runAsync()]);
    assertOpen(signal);
    return result;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

type Request = { method?: string; json?: unknown; bytes?: ArrayBuffer; timeoutMs?: number };
type ApiOptions = { signal?: AbortSignal; onUnauthorized?: () => void };

export function createApi(url: string, token?: string, { signal, onUnauthorized }: ApiOptions = {}) {
  const base = `${url}/api/v4`;
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  async function requestAsync<T>(path: string, options: Request = {}, isEmpty = false) {
    const { method = 'GET', json, bytes, timeoutMs = REQUEST_TIMEOUT_MS } = options;
    const controller = new AbortController();
    const requestHeaders: Record<string, string> = { ...headers, Accept: 'application/json' };
    if (json !== undefined) requestHeaders['Content-Type'] = 'application/json';
    if (bytes) requestHeaders['Content-Type'] = 'application/octet-stream';

    let timer: ReturnType<typeof setTimeout> | undefined;

    function assertRequestActive() {
      assertOpen(signal);
      if (controller.signal.aborted) throw new Error('Mattermost request timed out.');
    }

    async function fetchAndReadAsync() {
      // React Native's default fetch does not honor redirect mode. Expo's does.
      const fetchAsync = native ? (await import('expo/fetch')).fetch : globalThis.fetch;
      assertRequestActive();
      const response = await fetchAsync(`${base}${path}`, {
        method, headers: requestHeaders, body: bytes ?? (json === undefined ? undefined : JSON.stringify(json)),
        signal: controller.signal, redirect: 'manual', credentials: 'omit',
      });
      assertRequestActive();
      if (response.status >= 300 && response.status < 400) {
        throw new HttpError(response.status, 'Mattermost redirected the request. Use the final HTTPS server address.');
      }
      if (response.redirected || !response.status) throw new Error('Mattermost request was blocked.');
      if (!response.ok) {
        if (response.status === 401) onUnauthorized?.();
        throw new HttpError(response.status, `Mattermost returned HTTP ${response.status}.`);
      }
      return { data: isEmpty ? undefined as T : await response.json() as T, headers: response.headers };
    }

    try {
      return await whileOpenAsync(signal, () => {
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error('Mattermost request timed out.'));
            controller.abort();
          }, timeoutMs);
        });
        return Promise.race([deadline, fetchAndReadAsync()]);
      }, () => controller.abort());
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    responseAsync: requestAsync,
    async jsonAsync<T>(path: string, options?: Request): Promise<T> {
      return (await requestAsync<T>(path, options)).data;
    },
    async emptyAsync(path: string, options?: Request) {
      await requestAsync<void>(path, options, true);
    },
    download(fileId: string) {
      assertOpen(signal);
      return { url: `${base}/files/${pathSegment(fileId)}`, headers: { ...headers } };
    },
  };
}
