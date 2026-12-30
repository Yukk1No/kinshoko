import { useLeaving } from "../ui/useLeaving";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ColorPanel } from "./ColorPanel";
import { ColorStrip } from "./ColorStrip";
import type { ColorSearch } from "./colorSearch";
import type { ColorSource } from "./useColorCounts";
import type { ColorView } from "./useColorSearch";

/** 主区比这还窄时，三档挪到试色旁边，名字收起。 */
const COMPACT = 600;

/**
 * 顶栏与图片墙之间的一段：选色区、顶栏写不下时的那一行颜色。
 * 它占着自己的高度，墙整个往下让；什么都没有时高度是 0。
 */
export function ColorZone({
  view,
  colors: { change, clear, onFull, source, setOpen },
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
    /** 打开或收起选色区；没算完颜色的图太多时不会打开。 */
    setOpen: (open: boolean) => void;
  };
  /** 顶栏里的查找框收成了钮，写不下颜色。 */
  folded: boolean;
  /** 找到几张。 */
  count: string | null;
  children?: ReactNode;
}) {
  const { search, open, picking, setPicking } = view;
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
      <Fold open={open}>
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
      </Fold>
      <Fold open={!open && folded && search.list.length > 0}>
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
      </Fold>
      {children}
    </div>
  );
}

/** 往下展开、往上收起的一段：高度连着走，下面的墙跟着让。收起途中留着最后的样子，不能再操作。 */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const { mounted, leaving } = useLeaving(open);
  const last = useRef(children);
  if (open) last.current = children;
  if (!mounted) return null;
  return (
    <div className="color-fold" data-leaving={leaving || undefined} inert={leaving} aria-hidden={leaving || undefined}>
      <div>{last.current}</div>
    </div>
  );
}
