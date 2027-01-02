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

export function readingRows(data: Message[], previous: Message[], edgeId?: string): Message[] {
  if (!edgeId || previous === data) return data;
  const edge = data.findIndex(row => row.id === edgeId);
  if (edge <= 0) return data;

  // A new post, deletion, delivery change or reaction isn't a streaming text edit.
  const old = new Map(previous.map(row => [row.id, row]));
  let rows = data;
  for (let i = 0; i < edge; i++) {
    const post = data[i];
    const before = old.get(post.id);
    if (!before || before.delivery || post.delivery || !post.edit_at || post.message === before.message) continue;
    if (rows === data) rows = data.slice();
    rows[i] = before;
  }
  return rows;
}

export type Reading = { offset: number; viewport: number };

// Android anchors content changes. Only a viewport resize (keyboard or composer)
// needs a separate correction to keep the top line in the same place.
export function readingOffset(previous: Reading, viewport: number) {
  return Math.max(0, previous.offset + (previous.viewport ? previous.viewport - viewport : 0));
}
