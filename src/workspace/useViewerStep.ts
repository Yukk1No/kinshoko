import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { BrowserCard, WallHandle } from "../wall/Wall";
import { pagesOf } from "../wall/imageSets";

export function useViewerStep({
  viewing,
  setViewing,
  loadedCards,
  resultCount,
  wall,
}: {
  viewing: BrowserCard | null;
  setViewing: (card: BrowserCard | null) => void;
  loadedCards: BrowserCard[];
  resultCount: number | null;
  wall: RefObject<WallHandle | null>;
}) {
  /**
   * 查看器里的上一张 / 下一张按图片墙的顺序走；走过已读到的卡片时先读下一页，读到后再换图。
   * 叠成一摞的图集（#418）按它的各页走：先在这一摞里翻，翻完接着墙上的下一格，往回同理。墙上一摞只占一格，
   * 查看器的序号与张数（resultCount）仍按每一张图算。一摞里只有这次浏览能显示的页（符合查找、不被安全模式藏起），
   * 被藏的页不进序号与张数。
   */
  const sequence = useMemo(() => pagesOf(loadedCards), [loadedCards]);
  const cursor = useRef(-1);
  const id = viewing?.id;
  const at = useMemo(() => {
    if (id === undefined) return -1;
    const index = cursor.current;
    return sequence[index]?.id === id ? index : sequence.findIndex((card) => card.id === id);
  }, [sequence, id]);
  const pendingStep = useRef<{ from: string; index: number } | null>(null);
  const show = useCallback(
    (index: number) => {
      pendingStep.current = null;
      cursor.current = index;
      setViewing(sequence[index] ?? null);
    },
    [sequence, setViewing],
  );
  /** 返回那一头还有没有图：已换过去，或正在读下一页、读到就换，都是 true。 */
  const step = (delta: -1 | 1): boolean => {
    const index = at + delta;
    if (sequence[index]) {
      show(index);
      return true;
    }
    if (delta === 1 && viewing && index < (resultCount ?? 0)) {
      pendingStep.current = { from: viewing.id, index };
      wall.current?.loadMore();
      return true;
    }
    return false;
  };
  useEffect(() => {
    const pending = pendingStep.current;
    if (!pending) return;
    // 换了图、关了查看器或结果变了：放弃这次等待。正在看的这张刚被移走（在查看器里删除）时接着等，后一张补到它的位置。
    if (id !== pending.from || (at >= 0 && at !== pending.index - 1)) {
      pendingStep.current = null;
      return;
    }
    const nextIndex = at < 0 ? pending.index - 1 : pending.index;
    if (sequence[nextIndex]) {
      show(nextIndex);
    } else if (at < 0 && nextIndex >= (resultCount ?? 0)) {
      // 后面其实没有图了：看上一张，一张不剩就关闭。
      show(nextIndex - 1);
    } else if (at < 0) {
      // 移走时图片墙会重读，刚才那次读下一页可能已作废。
      wall.current?.loadMore();
    }
  }, [sequence, resultCount, id, at, show, wall]);

  return { viewingIndex: at, step, loaded: sequence.length };
}
