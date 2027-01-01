import { expect, test } from 'bun:test';
import type { Message } from '../../model';
import { historyWindow, newMessages, readingOffset } from './position';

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

test('an inverted viewport keeps the same top line when the keyboard and composer change height', () => {
  const reading = { offset: 500, viewport: 700, latestHeight: 80 };
  expect(readingOffset(reading, 400, 80)).toBe(800);
  expect(readingOffset(reading, 320, 80)).toBe(880);
  expect(readingOffset(reading, 800, 80)).toBe(400);
});

test('only compensate an edit within a tall newest message; native anchoring handles later cells', () => {
  const reading = { offset: 300, viewport: 600, latestHeight: 1200 };
  expect(readingOffset(reading, 600, 1450)).toBe(550);
  expect(readingOffset(reading, 600, 200)).toBe(0);
  expect(readingOffset({ ...reading, offset: 1400 }, 600, 1450)).toBe(1400);
});
