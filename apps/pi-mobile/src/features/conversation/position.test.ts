import { expect, test } from 'bun:test';
import type { Message } from '../../model';
import { historyWindow, newMessages, readingOffset, readingRows } from './position';

function message(id: string, changes?: Partial<Message>): Message {
  return { id, user_id: 'other', message: id, channel_id: 'room', root_id: '', create_at: 1, update_at: 1, ...changes };
}

test('a late first page puts the newest post at the bottom regardless of its height', () => {
  expect(historyWindow([], 2)).toEqual({ data: [], hasOlder: false });
  const rows = [message('old'), message('recent'), message('report', { message: 'paragraph\n\n'.repeat(100) })];
  const { data, hasOlder } = historyWindow(rows, 2);
  expect(data.map(row => row.id)).toEqual(['report', 'recent']);
  expect(hasOlder).toBe(true);
  expect(rows[0].id).toBe('old');
});

test('thread pages reveal the root only when there is no gap before the oldest visible reply', () => {
  const rows = [message('root'), ...['first', 'second', 'last'].map(id => message(id, { root_id: 'root' }))];
  expect(historyWindow(rows, 2, 'root').data.map(row => row.id)).toEqual(['last', 'second']);
  const all = historyWindow(rows, 3, 'root');
  expect(all.data.map(row => row.id)).toEqual(['last', 'second', 'first', 'root']);
  expect(all.hasOlder).toBe(false);
});

test('retaining a reader does not trim the oldest visible row to make room for arrivals', () => {
  const rows = ['page before', 'oldest visible', 'anchor', 'new 1', 'new 2'].map(id => message(id));
  const window = historyWindow(rows, 2, undefined, 'anchor');
  expect(window.data.map(row => row.id)).toEqual(['new 2', 'new 1', 'anchor', 'oldest visible']);
  expect(window.hasOlder).toBe(true);
});

test('a new-message badge counts other people’s posts below the reading position, not edits, history or echoes', () => {
  const data = [message('new'), message('queued', { delivery: 'queued' }), message('own', { user_id: 'me' }),
    message('newer'), message('anchor', { edit_at: 4 }), message('older')];
  expect(newMessages(data, 'anchor', 'me')).toBe(2);
  expect(newMessages(data, 'new', 'me')).toBe(0);
  expect(newMessages(data, undefined, 'me')).toBe(0);
  expect(newMessages(data, 'removed', 'me')).toBe(0);
});

test('continuous edits below a reader stay out of layout until the row is visible again', () => {
  const before = [message('active'), message('reading'), message('older')];
  let displayed = before;
  let data = before;
  for (let i = 1; i <= 60; i++) {
    data = [message('active', { message: 'updated '.repeat(i), edit_at: i }), before[1], before[2]];
    displayed = readingRows(data, displayed, 'reading');
    expect(displayed[0]).toBe(before[0]);
  }
  expect(readingRows(data, displayed, 'active')).toBe(data);
  expect(readingRows(data, displayed, undefined)).toBe(data);
});

test('a held edit follows its ID, never conceals a new post or resurrects a deleted row', () => {
  const previous = [message('active'), message('reading')];
  const rows = [message('arrival'), message('active', { message: 'edited', edit_at: 3 }), message('reading', { message: 'visible edit', edit_at: 4 })];
  expect(readingRows(rows, previous, 'reading')).toEqual([rows[0], previous[0], rows[2]]);
  const remaining = rows.slice(0, 1);
  expect(readingRows(remaining, previous, 'reading')).toBe(remaining);
  expect(newMessages(rows, 'active', 'me')).toBe(1);
});

test('an inverted viewport keeps the same top line when the keyboard and composer change height', () => {
  const reading = { offset: 500, viewport: 700 };
  expect(readingOffset(reading, 400)).toBe(800);
  expect(readingOffset(reading, 320)).toBe(880);
  expect(readingOffset(reading, 800)).toBe(400);
});

test('initial layout and content-only updates need no JS scroll; a larger viewport stops at latest', () => {
  expect(readingOffset({ offset: 120, viewport: 0 }, 600)).toBe(120);
  expect(readingOffset({ offset: 120, viewport: 600 }, 600)).toBe(120);
  expect(readingOffset({ offset: 120, viewport: 600 }, 800)).toBe(0);
});
