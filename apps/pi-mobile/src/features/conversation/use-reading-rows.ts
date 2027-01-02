import { useCallback, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import type { ViewToken } from 'react-native';
import type { Message } from '../../model';
import { readingRows } from './position';

// SQLite stays current. Defer only rendering edits below the reading edge, so repeated
// Markdown reflow and pixel rounding can't disturb an otherwise stationary reader.
export function useReadingRows(data: Message[], reading: boolean) {
  const previous = useRef<Message[]>([]);
  const edge = useRef<string | undefined>(undefined);
  const [revision, reveal] = useReducer(n => n + 1, 0);
  const rows = useMemo(() => readingRows(data, previous.current, reading ? edge.current : undefined),
    [data, reading, revision]);
  const held = useRef(new Set<string>());

  useLayoutEffect(() => {
    previous.current = rows;
    held.current.clear();
    if (rows === data) return;
    rows.forEach((row, index) => {
      if (row !== data[index]) held.current.add(row.id);
    });
  }, [data, rows]);

  const observe = useCallback((viewable: ViewToken<Message>[]) => {
    // Index zero is the newest item. Normal scrolling shouldn't trigger a React render.
    const newest = viewable[0]?.item.id;
    if (!newest || newest === edge.current) return;
    edge.current = newest;
    if (viewable.some(row => held.current.has(row.item.id))) reveal();
  }, []);

  return { rows, observe };
}
