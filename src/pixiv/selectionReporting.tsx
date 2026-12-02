import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { CompassSelection } from "./compass/types";

/**
 * 订阅页底部罗盘 Dock 的多选来源（#959）：眼下这面墙或画师名录把自己的选择与批量动作报上来；
 * 卸载或不再是活动墙时交还。和详情面板一样按 owner 认人，保活墙藏在后面也不会抢掉活动墙的选择。
 */
type SelectionReport = CompassSelection | null;

type SelectionContextValue = {
  selection: SelectionReport;
  report: (owner: object, selection: SelectionReport) => void;
};

const SelectionContext = createContext<SelectionContextValue | null>(null);

export function PixivSelectionProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<{ owner: object; selection: CompassSelection } | null>(null);
  const report = useCallback((owner: object, selection: SelectionReport) => {
    setCurrent((prev) => (selection ? { owner, selection } : prev?.owner === owner ? null : prev));
  }, []);
  const value = useMemo(() => ({ selection: current?.selection ?? null, report }), [current, report]);
  return <SelectionContext value={value}>{children}</SelectionContext>;
}

/** 没有 Provider（组件单测）时为空：墙与名录照常工作，只是不把多选交给罗盘 Dock。 */
export function usePixivSelectionContext(): SelectionContextValue | null {
  return useContext(SelectionContext);
}
