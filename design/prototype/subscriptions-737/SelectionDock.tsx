import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { motion } from "motion/react";
import { ArrowDownToLine, FolderInput, Heart, X } from "lucide-react";
import { Dock, type DockItem } from "../../../src/ui/Dock";
import { arcSpring } from "../../../src/ui/motion";
import { useReducedMotion } from "../../../src/ui/reducedMotion";
import { selectionBarCompact, selectionBarPlacement } from "../../../src/wall/selectionBarPlacement";
import { protoStore } from "./store";
import type { SelectionModel } from "./workState";

export function SelectionDock({
  selection,
  wallContainer,
  onClear,
}: {
  selection: SelectionModel;
  wallContainer: RefObject<HTMLDivElement | null>;
  onClear: () => void;
}) {
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [wallWidth, setWallWidth] = useState(0);
  const [barWidth, setBarWidth] = useState(0);

  const measureWall = useEffectEvent(() => {
    const el = wallContainer.current;
    if (el) setWallWidth(el.clientWidth);
  });

  useLayoutEffect(() => {
    const el = wallContainer.current;
    if (!el) return;
    measureWall();
    const ro = new ResizeObserver(measureWall);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wallContainer]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setBarWidth(el.offsetWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selection.mode]);

  if (selection.mode !== "multiWorks" && selection.mode !== "multiPages") return null;

  const isPages = selection.mode === "multiPages";
  const count = isPages ? selection.pageIndices.length : selection.works.length;
  const compact = selectionBarCompact(wallWidth, barWidth);
  const cornerLeft = Math.max(0, wallWidth - 76);
  const { left } = selectionBarPlacement({ wallWidth, barWidth, cornerLeft });

  const items: DockItem[] = isPages
    ? [
        {
          id: "collect-pages",
          label: `收进选中的 ${count} 页`,
          tone: "primary",
          icon: <ArrowDownToLine size={18} strokeWidth={1.75} />,
        },
        {
          id: "elsewhere-pages",
          label: "收到别处…",
          icon: <FolderInput size={18} strokeWidth={1.75} />,
        },
        "sep",
        { id: "clear", label: "取消选择", icon: <X size={18} strokeWidth={1.75} /> },
      ]
    : [
        {
          id: "favorite",
          label: "收藏",
          tone: "primary",
          note: "在 pixiv 收藏并收进图库",
          icon: <Heart size={18} strokeWidth={1.75} />,
        },
        {
          id: "collect",
          label: "收进图库",
          icon: <ArrowDownToLine size={18} strokeWidth={1.75} />,
        },
        {
          id: "elsewhere",
          label: "收到别处…",
          icon: <FolderInput size={18} strokeWidth={1.75} />,
        },
        "sep",
        { id: "clear", label: "取消选择", icon: <X size={18} strokeWidth={1.75} /> },
      ];

  const handleSelect = (id: string) => {
    if (id === "clear") {
      onClear();
      return;
    }
    if (isPages) {
      const itemsList = [{ workId: selection.work.id, pages: selection.pageIndices }];
      if (id === "collect-pages") void protoStore.startBatch(itemsList, "collectPages");
      else if (id === "elsewhere-pages") void protoStore.startBatch(itemsList, "collectPages", true);
      return;
    }
    const itemsList = selection.works.map((w) => ({ workId: w.id, pages: null }));
    if (id === "favorite") void protoStore.startBatch(itemsList, "favorite");
    else if (id === "collect") void protoStore.startBatch(itemsList, "collect");
    else if (id === "elsewhere") void protoStore.startBatch(itemsList, "collect", true);
  };

  return (
    <motion.div
      ref={rootRef}
      className="selbar-float p737-selbar"
      initial={{ opacity: 0, y: reduced ? 0 : 20, x: left }}
      animate={{ opacity: 1, y: 0, x: left }}
      exit={{ opacity: 0, y: reduced ? 0 : 20 }}
      transition={reduced ? { duration: 0 } : arcSpring.morph}
    >
      <Dock
        label="批量操作"
        items={items}
        onSelect={handleSelect}
        className={compact ? "is-compact" : ""}
        readout={<b>{isPages ? (compact ? `${count} 页` : `已选 ${count} 页`) : compact ? `${count} 件` : `已选 ${count} 件`}</b>}
      />
    </motion.div>
  );
}
