import { expect, test } from 'bun:test';
import { completionAt, quoteText } from './text';

test('mention completion replaces the whole token at the cursor but not surrounding text', () => {
  expect(completionAt('Hi @Alex and Sam', 6)).toEqual({ kind: 'mention', start: 3, end: 8, query: 'al' });
  expect(completionAt('alex@example', 12)).toBeUndefined();
});

test('emoji completion accepts a search within an existing shortcode', () => {
  expect(completionAt('ship :rocket: now', 9)).toEqual({ kind: 'emoji', start: 5, end: 13, query: 'roc' });
  expect(completionAt('12:30', 5)).toBeUndefined();
});

test('quoting a message includes blank and multiline text', () => {
  expect(quoteText('first\r\n\r\nsecond')).toBe('> first\n> \n> second');
});
