import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { PageSurface } from "../ui/PageFrame";
import { WallActiveContext } from "./PixivInspector";

/** 新的一处等这么久还没有内容，就不再留旧的，换成它自己的“正在读取”：再留下去像是没点上。 */
export const HOLD_LIMIT_MS = 1000;

const ViewReadyContext = createContext<(ready: boolean) => void>(() => {});
/** 旧面退场时，外框再读一次当前面的滚动位置。 */
export const ViewReleasedContext = createContext<(() => void) | null>(null);

/** 一处有东西可看了（有内容、空状态或读取失败的原因）就报 `true`，前一处才退场。 */
export function useViewReady(ready: boolean) {
  const report = useContext(ViewReadyContext);
  useLayoutEffect(() => {
    if (!ready) return;
    report(true);
    return () => report(false);
  }, [ready, report]);
}

type View = {
  key: string;
  node: ReactNode;
  /** 离开后仍挂着（新作、推荐、画师名录），再回来时墙与滚动位置都在。 */
  keep?: boolean;
};

/**
 * 订阅页各处之间的切换：点了新的一处，旧的那面留在上面，等新的有内容了再用 --t-fast 淡掉，中间不出现空白。
 * 留着的那面看得见、点不到（`inert`）。连着点几处时一直留着最先看到的那面，只有最后点的那处换上来。
 * `resetKey` 一变（开关安全模式）当场收掉旧的：它还是按原来的样子画的。
 */
export function HeldViews({
  views,
  current,
  resetKey,
  carried = null,
}: {
  views: View[];
  current: string;
  resetKey: unknown;
  /** 换到这一处时有东西从旧的那面接过来（画师卡片变成名片）：旧的当场退场，不等新的有内容。 */
  carried?: string | null;
}) {
  const [ready, setReady] = useState<ReadonlySet<string>>(() => new Set());
  const [held, setHeld] = useState<View | null>(null);
  /** 等过了头：不管新的有没有内容，旧的都退场。 */
  const [expired, setExpired] = useState(false);
  const [previous, setPrevious] = useState(current);
  const [previousReset, setPreviousReset] = useState(resetKey);
  const latest = useRef<View | null>(null);
  if (previous !== current) {
    setPrevious(current);
    setExpired(false);
    // 前一处还没内容时不留它，继续留更早的那面。
    const next = ready.has(previous) ? latest.current : held;
    setHeld(next?.key === current ? null : next);
  }
  if (previousReset !== resetKey) {
    setPreviousReset(resetKey);
    setHeld(null);
  }
  const shown = views.find((view) => view.key === current) ?? null;
  useLayoutEffect(() => {
    latest.current = shown;
  });

  const report = useCallback((key: string, on: boolean) => {
    setReady((before) => {
      if (before.has(key) === on) return before;
      const after = new Set(before);
      if (on) after.add(key);
      else after.delete(key);
      return after;
    });
  }, []);

  const heldKey = held?.key ?? null;
  const fading = heldKey !== null && (expired || carried === current || ready.has(current));
  // ArtistCardFlight 在布局时交接焦点、报告 carried。等同一轮布局结束再锁住仍被盖住的去处，首帧前就生效。
  const [laidOut, setLaidOut] = useState(current);
  useLayoutEffect(() => setLaidOut(current), [current]);
  const covered = heldKey !== null && !fading && laidOut === current;
  const onRelease = useContext(ViewReleasedContext);
  useLayoutEffect(() => {
    if (heldKey === null) onRelease?.();
  }, [heldKey, onRelease]);

  useEffect(() => {
    if (heldKey === null) return;
    const timer = fading
      ? setTimeout(() => setHeld(null), tokenMs(carried === current && reducedNow() ? "--t-calm" : "--t-fast"))
      : setTimeout(() => setExpired(true), HOLD_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [heldKey, fading, current, carried]);

  const mounted = views.filter((view) => view.keep || view.key === current);
  // 不常挂的那面照离开时的样子画，不跟着新的状态变。
  if (held && !mounted.some((view) => view.key === held.key)) mounted.push(held);
  return mounted.map((view) => (
    <HeldView
      key={view.key}
      id={view.key}
      covered={covered && view.key === current}
      carried={carried === current}
      state={view.key === current ? "shown" : view.key === heldKey ? (fading ? "fading" : "held") : "away"}
      report={report}
    >
      {view.node}
    </HeldView>
  ));
}

function HeldView({
  id,
  state,
  covered,
  carried,
  report,
  children,
}: {
  id: string;
  state: "shown" | "held" | "fading" | "away";
  covered: boolean;
  carried: boolean;
  report: (key: string, on: boolean) => void;
  children: ReactNode;
}) {
  const shown = state === "shown";
  const ready = useCallback((on: boolean) => report(id, on), [report, id]);
  return (
    <PageSurface
      className="pw-view"
      data-away={state === "away" ? "" : undefined}
      data-held={state === "held" || state === "fading" ? state : undefined}
      data-carried={state === "fading" && carried ? "" : undefined}
      aria-hidden={!shown || undefined}
      inert={!shown || covered}
    >
      <WallActiveContext value={shown}>
        <ViewReadyContext value={ready}>{children}</ViewReadyContext>
      </WallActiveContext>
    </PageSurface>
  );
}
