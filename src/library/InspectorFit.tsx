import { type ReactNode, useRef } from "react";
import { type TagFold, useTagFold } from "./tagFold";

/** 这里的标签不分档，没有可以收起的。 */
const NO_FOLD: readonly TagFold[] = [0];

/**
 * 选中几张、全选与图集的标签区，以及订阅作品的整块内容：间距和单图用同一次测量决定（`useTagFold`），
 * 放得下用宽松间距，放不下先收紧，再放不下才滚。
 * `content` 变了就重量一次：会让内容变高变矮的都要算进去。
 */
export function InspectorFit({ content, children }: { content: unknown; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const { tight, fold } = useTagFold(box, true, NO_FOLD, content);
  return (
    <div ref={box} className="insp-fold" data-tight={tight ? "" : undefined} data-fold={fold}>
      {children}
    </div>
  );
}
