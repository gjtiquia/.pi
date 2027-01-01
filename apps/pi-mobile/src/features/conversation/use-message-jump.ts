import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { FlatList, ViewToken } from 'react-native';
import type { Message } from '../../model';

// An off-window index can only be estimated until FlatList renders enough measured cells.
// Keep the intended ID, not an array index that incoming posts can move. A drag always wins.
export function useMessageJump(list: RefObject<FlatList<Message> | null>, data: Message[], onNotice: (text: string) => void) {
  const [highlight, setHighlight] = useState<string>();
  const [destination, setDestination] = useState<string>();
  const visible = useRef(new Set<string>());
  const rows = useRef(data);
  rows.current = data;

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken<Message>[] }) => {
    visible.current = new Set(viewableItems.map(row => row.item.id));
  }, []);

  const onScrollToIndexFailed = useCallback(({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
    list.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: false });
  }, [list]);

  useEffect(() => {
    if (!destination) return;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    function seek(id: string) {
      const index = rows.current.findIndex(post => post.id === id);
      if (attempts > 0 && visible.current.has(id)) {
        setHighlight(id);
        setDestination(undefined);
        return;
      }
      if (index < 0 || attempts >= 24) {
        onNotice('Could not reach this message. Try loading more history.');
        setDestination(undefined);
        return;
      }
      attempts++;
      list.current?.scrollToIndex({ index, viewPosition: 0.8, animated: false });
      timer = setTimeout(() => seek(id), 100);
    }
    seek(destination);
    return () => clearTimeout(timer);
  }, [destination, list, onNotice]);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(undefined), 4000);
    return () => clearTimeout(timer);
  }, [highlight]);

  return { highlight, jump: setDestination, onViewableItemsChanged, onScrollToIndexFailed };
}
