import { createContext, memo, useCallback, useContext, useLayoutEffect, useState } from "react";
import { useHeldView } from "../wall/useHeldView";
import { reducedNow } from "../ui/reducedMotion";
import { PageSurface } from "../ui/PageFrame";
import { WallActiveContext } from "./PixivInspector";
import { type Feedback, FeedbackContext } from "./useFeedback";

export { HOLD_LIMIT_MS } from "../wall/useHeldView";
type View = { key: string; node: React.ReactNode; keep?: boolean; group?: string };
const ViewReadyContext = createContext<(ready: boolean) => void>(() => {});
export const ViewReleasedContext = createContext<(() => void) | null>(null);

export function useViewReady(ready: boolean) {
  const report = useContext(ViewReadyContext);
  useLayoutEffect(() => {
    if (!ready) return;
    report(true);
    return () => report(false);
  }, [ready, report]);
}

type Props = { views: View[]; current: string; resetKey: unknown; carried?: string | null };

/** 连切时只保留最后一面已有内容的墙。安全范围变化立即丢弃旧面。 */
export function HeldViews({ views, current, resetKey, carried }: Props) {
  const [ready, setReady] = useState(() => new Set<string>());
  const feedback = useContext(FeedbackContext);
  const shownView = views.find((view) => view.key === current) ?? null;
  const carry = carried === current;
  const loaded = ready.has(current);
  const { previous, held, fading } = useHeldView(current, resetKey, loaded ? shownView : null, loaded || carry, {
    group: shownView?.group,
    calm: carry && reducedNow(),
  });
  const report = useCallback((id: string, on: boolean) => {
    setReady((before) => {
      if (before.has(id) === on) return before;
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  // 让画师卡片先交接焦点，再锁住被盖住的去处。
  const [laidOut, setLaidOut] = useState(current);
  const release = useContext(ViewReleasedContext);
  useLayoutEffect(() => setLaidOut(current), [current]);
  useLayoutEffect(() => {
    if (!held) release?.();
  }, [held, release]);
  const mounted = views.filter((view) => view.keep || view.key === current);
  if (previous && !mounted.some((view) => view.key === previous.key)) mounted.push(previous);
  return mounted.map(({ key, node }) => {
    const shown = key === current;
    const leaving = key === held?.key;
    const away = !shown && !leaving;
    return (
      <PageSurface
        key={key}
        className="pw-view"
        data-away={away ? "" : undefined}
        data-held={leaving ? (fading ? "fading" : "held") : undefined}
        data-carried={leaving && fading && carry ? "" : undefined}
        aria-hidden={!shown || undefined}
        inert={!shown || (!!held && !fading && laidOut === current)}
      >
        <WallActiveContext value={shown}>
          <Content id={key} report={report} away={away} resetKey={resetKey} feedback={feedback}>
            {node}
          </Content>
        </WallActiveContext>
      </PageSurface>
    );
  });
}

// 反馈的内层 Provider 与节点一起冻结，返回或切换安全范围时一次补齐。
type ContentProps = Pick<Props, "resetKey"> & {
  id: string;
  away: boolean;
  feedback: Feedback | null;
  children: React.ReactNode;
  report: (id: string, ready: boolean) => void;
};
const Content = memo(
  function Content({ id, report, feedback, children }: ContentProps) {
    const ready = useCallback((on: boolean) => report(id, on), [report, id]);
    return (
      <ViewReadyContext value={ready}>
        <FeedbackContext value={feedback}>{children}</FeedbackContext>
      </ViewReadyContext>
    );
  },
  (a, b) =>
    a.resetKey === b.resetKey &&
    a.away === b.away &&
    (a.away ? a.feedback?.expired === b.feedback?.expired : a.children === b.children && a.feedback === b.feedback),
);
