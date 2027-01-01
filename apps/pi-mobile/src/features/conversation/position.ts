import type { Message } from '../../model';

// SQLite returns chronological history, with an extra root on threads. In the inverted list
// index zero is the newest row, so native offset zero is the bottom even for a screen-tall post.
export function historyWindow(rows: Message[], limit: number, rootId?: string, retainFrom?: string) {
  const anchor = retainFrom ? rows.findIndex(post => post.id === retainFrom) : -1;
  if (anchor >= 0) limit += rows.length - 1 - anchor;
  const replies = rows.length - Number(!!rootId && rows[0]?.id === rootId);
  const hasOlder = replies > limit;
  return { data: rows.slice(hasOlder ? -limit : 0).reverse(), hasOlder };
}

// Compare stable post IDs, not row counts: paging and streaming edits are not arrivals.
export function newMessages(data: Message[], anchor: string | undefined, ownId: string) {
  if (!anchor) return 0;
  const index = data.findIndex(post => post.id === anchor);
  if (index <= 0) return 0;
  return data.slice(0, index).filter(row => !row.delivery && row.user_id !== ownId).length;
}

export type Reading = { offset: number; viewport: number; latestHeight: number };

// The native list already anchors rows when a *different* row changes height. Only compensate
// within the newest row itself, or when the visible area changes around the reader.
export function readingOffset(previous: Reading, viewport: number, latestHeight: number) {
  const viewportDelta = previous.viewport ? previous.viewport - viewport : 0;
  const insideLatest = previous.offset < previous.latestHeight;
  const growth = insideLatest ? latestHeight - previous.latestHeight : 0;
  return Math.max(0, previous.offset + growth + viewportDelta);
}
