import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import { ColorPanel } from "./ColorPanel";
import { ColorStrip } from "./ColorStrip";
import type { ColorSearch } from "./colorSearch";
import { PaletteNotice } from "./PaletteNotice";
import type { ColorSource } from "./useColorCounts";
import type { ColorView } from "./useColorSearch";

/** 主区比这还窄时，三档挪到试色旁边，名字收起。 */
const COMPACT = 600;

/**
 * 顶栏与图片墙之间的一段：选色区、顶栏写不下时的那一行颜色、旧图没算完的提示。
 * 它占着自己的高度，墙整个往下让；什么都没有时高度是 0。
 */
export function ColorZone({
  view,
  colors: { change, clear, onFull, source, missing, fill },
  folded,
  count,
  children,
}: {
  view: ColorView;
  colors: {
    change: (next: ColorSearch) => void;
    clear: () => void;
    onFull: () => void;
    source: ColorSource;
    missing: number;
    fill: PaletteFillStatus | null;
  };
  /** 顶栏里的查找框收成了钮，写不下颜色。 */
  folded: boolean;
  /** 找到几张。 */
  count: string | null;
  children?: ReactNode;
}) {
  const { search, open, setOpen, picking, setPicking, refresh } = view;
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => el.clientWidth && setNarrow(el.clientWidth < COMPACT);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="color-zone" ref={root}>
      {open ? (
        <ColorPanel
          search={search}
          onChange={change}
          onFull={onFull}
          source={source}
          picking={picking}
          onPicking={setPicking}
          compact={narrow || folded}
          tools={folded ? { count, onCollapse: () => setOpen(false) } : null}
        />
      ) : (
        folded &&
        search.list.length > 0 && (
          <ColorStrip
            search={search}
            count={count}
            onChange={change}
            onOpen={(cur) => {
              if (cur !== undefined) change({ ...search, cur });
              setOpen(true);
            }}
            onClear={clear}
          />
        )
      )}
      <PaletteNotice missing={missing} fill={fill} onRefresh={refresh} />
      {children}
    </div>
  );
}
