import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PixivWork } from "../bindings/PixivWork";

/** 查看器里的一页：哪一面墙格子（一段里的一件作品，格子 id）的第几页。 */
export type ViewedPage = { hostId: string; work: PixivWork; page: number };

/** 还剩这么几页就到已读到的末尾时，先要下一页作品：翻到最后一页时下一件已经读到了。 */
const NEAR_END_PAGES = 3;

/**
 * 订阅页查看器的翻页顺序（#735）：先按页序翻完当前作品的各页，再接着墙上顺序的下一件作品，往回同理；同图片墙查看器
 * 翻一摞图集。序号与张数按每一页算。只有墙上显示着的作品进这个顺序（安全模式开着时 R-18 作品不在）。
 *
 * 正在看的那一页不在墙上了（安全模式、重读），或这面墙不再是画师眼下看着的那一面（换了去处）时，在渲染中就关上查看器。
 * 翻页时墙上的选择换成正在看的那一格，关上后焦点与滚动回到它（共用墙的 `suspended` 契约）。
 */
export function usePixivViewing({
  sections,
  active,
  onNearEnd,
  select,
}: {
  sections: { key: string; works: PixivWork[] }[];
  active: boolean;
  onNearEnd?: () => void;
  /** 把墙上的选择换成这一页所在的格子。 */
  select: (hostId: string, page: number) => void;
}) {
  const [viewing, setViewing] = useState<{ hostId: string; page: number; index: number } | null>(null);
  const showing = active && viewing !== null;
  const sequence = useMemo<ViewedPage[]>(() => {
    const pages: ViewedPage[] = [];
    if (!showing) return pages;
    for (const section of sections) {
      for (const work of section.works) {
        const hostId = `${section.key}:${work.id}`;
        work.pages.forEach((_, page) => {
          pages.push({ hostId, work, page });
        });
      }
    }
    return pages;
  }, [sections, showing]);
  const index = useMemo(() => {
    if (!viewing) return -1;
    const matches = (entry: ViewedPage | undefined) => entry?.hostId === viewing.hostId && entry.page === viewing.page;
    return matches(sequence[viewing.index]) ? viewing.index : sequence.findIndex(matches);
  }, [sequence, viewing]);
  if (viewing && (index < 0 || !active)) setViewing(null);
  const current = index >= 0 && active ? sequence[index] : null;

  const live = useRef({ sections, sequence, index, select, onNearEnd });
  live.current = { sections, sequence, index, select, onNearEnd };

  /** 从墙上的一格打开（一摞或单页作品从 `page` 起，托盘里的页就从那一页起）。 */
  const open = useCallback((hostId: string, page = 0) => setViewing({ hostId, page, index: -1 }), []);
  /** 从详情面板或菜单打开：这件作品在墙上的第一格。 */
  const openWork = useCallback(
    (work: PixivWork, page = 0) => {
      const section = live.current.sections.find((s) => s.works.some((w) => w.id === work.id && w.pages[page]));
      if (section) open(`${section.key}:${work.id}`, page);
    },
    [open],
  );
  const step = useCallback((delta: -1 | 1) => {
    const { sequence: list, index: at } = live.current;
    const next = list[at + delta];
    if (!next) {
      // 已读到的最后一页还往后翻：下一页作品可能还没要（上一次读来的全被安全模式滤掉）。
      if (delta > 0) live.current.onNearEnd?.();
      return;
    }
    setViewing({ hostId: next.hostId, page: next.page, index: at + delta });
    live.current.select(next.hostId, next.page);
  }, []);
  const close = useCallback(() => setViewing(null), []);

  const nearEnd = current !== null && index >= sequence.length - NEAR_END_PAGES;
  // 每读来一页作品都再看一次：读来的不够三页可看的（安全模式滤掉、重复），仍在末尾附近就接着要。
  // biome-ignore lint/correctness/useExhaustiveDependencies: sequence 变了（读来新作品）也要再判断一次
  useEffect(() => {
    if (nearEnd) onNearEnd?.();
  }, [nearEnd, sequence, onNearEnd]);

  return {
    current,
    atEnd: current !== null && index === sequence.length - 1,
    position: current ? { index, total: sequence.length } : undefined,
    open,
    openWork,
    step,
    close,
  };
}
