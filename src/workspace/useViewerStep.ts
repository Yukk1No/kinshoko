import { useEffect, useMemo, useRef, type RefObject } from "react";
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
  const viewingIndex = viewing ? sequence.findIndex((card) => card.id === viewing.id) : -1;
  const pendingStep = useRef<{ from: string; index: number } | null>(null);
  /** 返回那一头还有没有图：已换过去，或正在读下一页、读到就换，都是 true。 */
  const step = (delta: -1 | 1): boolean => {
    const index = viewingIndex + delta;
    const next = sequence[index];
    if (next) {
      pendingStep.current = null;
      setViewing(next);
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
    const at = sequence.findIndex((card) => card.id === pending.from);
    // 换了图、关了查看器或结果变了：放弃这次等待。正在看的这张刚被移走（在查看器里删除）时接着等，后一张补到它的位置。
    if (viewing?.id !== pending.from || (at >= 0 && at !== pending.index - 1)) {
      pendingStep.current = null;
      return;
    }
    const nextIndex = at < 0 ? pending.index - 1 : pending.index;
    const next = sequence[nextIndex];
    if (next) {
      pendingStep.current = null;
      setViewing(next);
    } else if (at < 0 && nextIndex >= (resultCount ?? 0)) {
      // 后面其实没有图了：看上一张，一张不剩就关闭。
      pendingStep.current = null;
      setViewing(sequence[nextIndex - 1] ?? null);
    } else if (at < 0) {
      // 移走时图片墙会重读，刚才那次读下一页可能已作废。
      wall.current?.loadMore();
    }
  }, [sequence, resultCount, viewing, setViewing, wall]);

  return { viewingIndex, step, loaded: sequence.length };
}
