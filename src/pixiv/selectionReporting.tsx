import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { InspectorSlotSink } from "../wall/kit/inspectorSlot";
import type { CompassSelection } from "./compass/types";

/**
 * 订阅页底部罗盘 Dock 的多选来源（#959）：眼下这面墙或画师名录把自己的选择与批量动作报上来；
 * 卸载或不再是活动墙时交还。和详情面板一样按 owner 认人，保活墙藏在后面也不会抢掉活动墙的选择。
 */
type SelectionReport = CompassSelection | null;

const ReportContext = createContext<InspectorSlotSink<SelectionReport> | null>(null);
const SelectionContext = createContext<SelectionReport>(null);

export function PixivSelectionProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ owner: object; selection: CompassSelection } | null>(null);
  const report = useCallback((owner: object, selection: SelectionReport) => {
    setCurrent((prev) => (selection ? { owner, selection } : prev?.owner === owner ? null : prev));
  }, []);
  return (
    <ReportContext value={report}>
      <SelectionContext value={current?.selection ?? null}>{children}</SelectionContext>
    </ReportContext>
  );
}

/** 墙和名录只写，不随罗盘的选择变化重绘。单独挂载时无需 Provider。 */
export function usePixivSelectionReport() {
  return useContext(ReportContext);
}

export function usePixivSelection() {
  return useContext(SelectionContext);
}
