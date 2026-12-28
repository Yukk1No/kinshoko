// 查看器开合时缩略图与原图之间的共享元素过渡（#449）。
import { createRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { motion } from "motion/react";
import { arcSpring, tokenMs } from "../ui/motion";
import { useReducedMotion } from "../ui/reducedMotion";
import type { ViewerBackground } from "../bindings/ViewerBackground";
import type { FlightRect, LocateTile } from "./tileAnchor";

export type { FlightRect } from "./tileAnchor";
export { tokenMs };
/** 查看器层能打开的东西：只要一个格子 id。 */
export type Openable = { id: string };
/** 查看器此刻把图放在哪（窗口坐标），以及位图读到了哪一步。 */
export type ViewerPlaced = {
  rect: FlightRect;
  src: string | null;
  settled: boolean;
  /** 画师已经缩放或平移过：图的位置由画师说了算，飞行元素不再追着它飞。 */
  manual?: boolean;
  focus?: boolean;
  background?: ViewerBackground;
  orientation?: string;
  /** 这次查看开着黑白预览：飞行元素代替原图时也要黑白。 */
  grayscale?: boolean;
};
/** 查看器的过渡阶段，写在 `.viewer[data-flight]` 上，顶栏、Dock 与底色的进退由样式接管。 */
export type ViewerFlightAttr = "fly-in" | "land" | "fade-in" | "fade-out";

type Fly<T> = {
  kind: "fly";
  direction: "open" | "close";
  card: T;
  cardEl: HTMLElement;
  /** 飞行元素按卡片的矩形排版，靠变换到达查看区：放大只会加重遮蔽的模糊，从大尺寸缩小才会减轻它。 */
  box: FlightRect;
  host: { x: number; y: number };
  radius: string;
  src: string;
  veiled: boolean;
  grayscale: boolean;
  background?: ViewerBackground;
  windowed?: boolean;
  orientation?: string;
  /** 没有查看区位置时，缩略图留在格子里，按卡片的方式等比显示。 */
  from: FlightRect | null;
  to: FlightRect | null;
  /** 看上去到位了（弹簧的 visualDuration）：顶栏与 Dock 此时进入，不等弹簧的尾巴。 */
  inPlace: boolean;
  /** 真正落定（差不到 1 px）：此时才能换上原图。 */
  arrived: boolean;
  settled: boolean;
  /** 飞回途中卡片被滚出视口：就地淡出，卡片当场回来。 */
  lost?: boolean;
};
type Stage<T> =
  | {
      kind: "measure";
      direction: "open" | "close";
      card: T;
      resume: Fly<T> | null;
      retried?: boolean;
      windowed?: boolean;
    }
  | Fly<T>
  | { kind: "fade-in"; card: T }
  | { kind: "fade-out"; card: T }
  | null;

const transformTo = (box: FlightRect, rect: FlightRect) => ({
  x: rect.x - box.x,
  y: rect.y - box.y,
  scaleX: rect.width / box.width,
  scaleY: rect.height / box.height,
});

/**
 * 查看器开合的状态机。查看器保持挂载到飞行结束；`viewing` 变空时图片墙立刻接回焦点与滚动，不等动画。
 *
 * 用 motion 而不用 `startViewTransition`：后者要给新旧画面拍快照，查看器里的原图可能进入快照，安全模式下不能接受；
 * 过渡期间整页还会被冻结、不能交互，中途按返回也接不上。这里飞的是一个独立元素，遮蔽时它只拿卡片上的缩略图，原图全程隐藏。
 */
export function useViewerFlight<T extends Openable>({
  viewing,
  isSealed,
  locate,
  frame,
  instant,
  appear = false,
  scopeKey,
}: {
  viewing: T | null;
  /** 这一项此刻不能显示（安全模式封住）：对正在看的和只因过渡还留着的那一项都问。 */
  isSealed: (item: T) => boolean;
  locate: LocateTile;
  /** 飞行元素所在的层（铺满查看器所在的区域）：飞行元素按它的左上角排版。 */
  frame: RefObject<HTMLElement | null>;
  instant: boolean;
  /** 挂上时就开着的这一项也从格子飞出；不给时直接显示。 */
  appear?: boolean;
  /** 一变就收掉还留着的过渡：画师换了浏览范围、去处，或宿主撤销了这次查看。 */
  scopeKey: unknown;
}) {
  // 宿主每次渲染可以给新的 locate；量位置时取最新的，不为它重订滚动。
  const locateRef = useRef(locate);
  const reduced = useReducedMotion();
  const animated = !reduced && !instant;
  const lastCard = useRef(viewing);
  useLayoutEffect(() => {
    locateRef.current = locate;
    if (viewing) lastCard.current = viewing;
  }, [locate, viewing]);
  // 每张图单独接收位置。换图未提交时上一张仍能飞回，尺寸相同的新图也会重新上报。
  const [placed, setPlaced] = useState(createRef<ViewerPlaced>);
  const [session, setSession] = useState(0);
  const [prevId, setPrevId] = useState<string | null>(appear ? null : (viewing?.id ?? null));
  const [stage, setStage] = useState<Stage<T>>(null);
  const [prevScope, setPrevScope] = useState(scopeKey);
  /** 这次打开的查看器没能显示：原图不会读完，飞过来的那张没有东西可换，不再飞。 */
  const [stopped, setStopped] = useState(false);
  /** 这次关闭是画师按的返回。别的关闭（修订前进、安全模式、图已不在）是撤销这张图，不能再把它留在屏幕上。 */
  const [backing, setBacking] = useState<"window" | "wall" | null>(null);
  const id = viewing?.id ?? null;
  const sealed = (card: T | null) => !!card && isSealed(card);
  if (id !== prevId) {
    setPrevId(id);
    if (id !== null) {
      setPlaced(createRef<ViewerPlaced>());
      setStopped(false);
    }
    if (id === null) {
      setBacking(null);
      const card = lastCard.current!;
      const resume = backing !== "window" && stage?.kind === "fly" && stage.direction === "open" ? stage : null;
      setStage(
        animated && backing && !sealed(card)
          ? { kind: "measure", direction: "close", card, resume, windowed: backing === "window" }
          : null,
      );
    } else if (prevId === null) {
      setSession((value) => value + 1);
      setStage(animated ? { kind: "measure", direction: "open", card: viewing!, resume: null } : null);
    } else {
      // 飞行中换了图：直接到位。
      setStage(null);
    }
  }
  if (scopeKey !== prevScope) {
    setPrevScope(scopeKey);
    // 换了浏览范围或撤销了这次查看：还留着的飞回、淡出当场收掉；正在看的这张不受影响。
    if (!viewing) setStage(null);
  }
  // 过渡中途要求不再有动画（打开减弱动效、捕获请求）：直接到终态。
  if (stage && !animated) setStage(null);
  const closing =
    stage &&
    (stage.kind === "fade-out" || ((stage.kind === "fly" || stage.kind === "measure") && stage.direction === "close"));
  if (stage && stopped && !closing) setStage(null);
  // 飞回途中开启安全模式：立刻收掉。
  if (closing && sealed(stage.card)) setStage(null);

  useLayoutEffect(() => {
    if (stage?.kind !== "measure") return;
    const target = locateRef.current(stage.card.id);
    const hostRect = frame.current?.getBoundingClientRect();
    if (stage.direction === "open") {
      if (!target || !hostRect) {
        setStage({ kind: "fade-in", card: stage.card });
        return;
      }
      setStage({
        kind: "fly",
        direction: "open",
        card: stage.card,
        cardEl: target.el,
        box: target.rect,
        host: { x: hostRect.left, y: hostRect.top },
        radius: target.radius,
        src: target.thumbUrl,
        veiled: target.veiled,
        grayscale: !!placed.current?.grayscale,
        background: placed.current?.background,
        orientation: placed.current?.orientation,
        from: target.rect,
        to: placed.current?.rect ?? null,
        inPlace: false,
        arrived: false,
        settled: placed.current?.settled ?? false,
      });
      return;
    }
    // Returning focus can scroll the virtual wall and schedule a mount in this same layout pass.
    // Retry once before paint, without holding the viewer open for a missing or deleted tile.
    if (!target && !stage.retried) {
      setStage({ ...stage, retried: true });
      return;
    }
    if (!target || !hostRect) {
      setStage(tokenMs("--t") > 0 ? { kind: "fade-out", card: stage.card } : null);
      return;
    }
    if (stage.retried && document.activeElement === document.body) target.el.focus({ preventScroll: true });
    if (stage.resume && !target.veiled && !placed.current?.orientation) {
      setStage({
        ...stage.resume,
        background: placed.current?.background,
        orientation: undefined,
        direction: "close",
        cardEl: target.el,
        to: target.rect,
        inPlace: false,
        arrived: false,
      });
      return;
    }
    const veiled = target.veiled;
    setStage({
      kind: "fly",
      direction: "close",
      card: stage.card,
      cardEl: target.el,
      box: target.rect,
      host: { x: hostRect.left, y: hostRect.top },
      radius: target.radius,
      src: (!veiled && placed.current?.src) || target.thumbUrl,
      veiled,
      grayscale: !!placed.current?.grayscale,
      windowed: stage.windowed,
      background: placed.current?.background,
      orientation: veiled ? undefined : placed.current?.orientation,
      from: placed.current?.rect ?? null,
      to: target.rect,
      inPlace: false,
      arrived: false,
      settled: true,
    });
  }, [stage, frame, placed]);

  // 中途掉头时量落点这一步也留着飞行元素，它接着当前的位置与速度飞回去。
  const flying = stage?.kind === "fly" ? stage : stage?.kind === "measure" ? stage.resume : null;
  // 卡片用透明度藏起来而不是 visibility：图片墙刚把焦点接回它，不能丢。
  // 和飞行元素的增删在同一次提交里生效，否则落地时卡片会空一帧。
  const cardEl = flying && !flying.lost ? flying.cardEl : undefined;
  useLayoutEffect(() => {
    if (!cardEl) return;
    cardEl.dataset.flying = "";
    return () => {
      delete cardEl.dataset.flying;
    };
  }, [cardEl]);

  // 飞回途中画师滚动图片墙：落点跟着卡片走，卡片滚出视口就改为淡出。
  const following = stage?.kind === "fly" && stage.direction === "close" && !stage.lost ? stage.card.id : null;
  useLayoutEffect(() => {
    if (!following || !cardEl) return;
    const follow = (event?: Event) => {
      // 只跟墙的滚动：滚详情面板、侧栏这些不含这一格的区域不算。
      const scrolled = event?.target;
      if (scrolled instanceof Node && scrolled !== document && !scrolled.contains(cardEl)) return;
      const target = locateRef.current(following);
      const host = frame.current?.getBoundingClientRect();
      setStage((current) => {
        if (current?.kind !== "fly" || current.direction !== "close" || current.lost) return current;
        if (cardEl.dataset.leaving === "true" || (cardEl.dataset.veiled === "true" && !current.veiled)) return null;
        if (!target || !host) return { ...current, lost: true };
        if (target.veiled && !current.veiled) return null;
        const { to } = current;
        const same =
          to &&
          to.x === target.rect.x &&
          to.y === target.rect.y &&
          to.width === target.rect.width &&
          to.height === target.rect.height;
        return same && current.cardEl === target.el && host.left === current.host.x && host.top === current.host.y
          ? current
          : { ...current, cardEl: target.el, to: target.rect, host: { x: host.left, y: host.top } };
      });
    };
    // 滚动不冒泡：在捕获阶段听整页，墙的滚动容器是哪个元素都接得到。
    document.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    const observer = new ResizeObserver(() => follow());
    observer.observe(cardEl);
    const visibility = new MutationObserver(() => follow());
    visibility.observe(cardEl, { attributeFilter: ["data-veiled", "data-leaving", "data-wall-item"] });
    if (frame.current) observer.observe(frame.current);
    return () => {
      observer.disconnect();
      visibility.disconnect();
      window.removeEventListener("resize", follow);
      document.removeEventListener("scroll", follow, { capture: true });
    };
  }, [following, cardEl, frame]);
  const lost = !!flying?.lost;
  useEffect(() => {
    if (!lost) return;
    const timer = window.setTimeout(() => setStage(null), tokenMs("--t-fast"));
    return () => window.clearTimeout(timer);
  }, [lost]);

  const flyingIn = !!flying && flying.direction === "open" && !flying.inPlace;
  useEffect(() => {
    if (!flyingIn) return;
    const timer = window.setTimeout(
      () =>
        setStage((current) =>
          current?.kind === "fly" && current.direction === "open" ? { ...current, inPlace: true } : current,
        ),
      arcSpring.smooth.visualDuration * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [flyingIn]);
  const fading = !!flying && flying.direction === "open" && flying.arrived && flying.settled && !sealed(flying.card);
  useEffect(() => {
    if (!fading) return;
    const timer = window.setTimeout(() => setStage(null), tokenMs("--t-fast"));
    return () => window.clearTimeout(timer);
  }, [fading]);
  const fadeOut = stage?.kind === "fade-out";
  useEffect(() => {
    if (!fadeOut) return;
    const timer = window.setTimeout(() => setStage(null), tokenMs("--t"));
    return () => window.clearTimeout(timer);
  }, [fadeOut]);

  const onPlaced = useCallback(
    (next: ViewerPlaced) => {
      placed.current = next;
      setStage((current) => {
        if (current?.kind !== "fly" || current.direction !== "open") return current;
        // 打开途中画师缩放或平移：当场结束飞行，换上查看器里的图。追着新落点飞会盖出查看区，还拖着弹簧的尾巴。
        if (next.manual) return null;
        const { to, settled, orientation, background } = current;
        const grayscale = !!next.grayscale;
        const same =
          to &&
          to.x === next.rect.x &&
          to.y === next.rect.y &&
          to.width === next.rect.width &&
          to.height === next.rect.height;
        return same &&
          settled === next.settled &&
          current.grayscale === grayscale &&
          orientation === next.orientation &&
          background === next.background
          ? current
          : {
              ...current,
              to: next.rect,
              settled: next.settled,
              grayscale,
              orientation: next.orientation,
              background: next.background,
            };
      });
    },
    [placed],
  );
  /** 画师按返回：在宿主关上查看器之前调用，查看器才飞回卡片。 */
  const back = useCallback(
    (bitmap: ViewerPlaced | null) => {
      // A portal remounts the flier. If we turn around mid-flight, start at its actual onscreen rect.
      const moving = bitmap?.focus && frame.current?.querySelector(".viewer-flier")?.getBoundingClientRect();
      placed.current = moving && bitmap ? { ...bitmap, rect: moving } : bitmap;
      setBacking(bitmap?.focus ? "window" : "wall");
    },
    [placed, frame],
  );
  const stop = useCallback(() => setStopped(true), []);
  const landed = useCallback(() => {
    setStage((current) =>
      current?.kind !== "fly"
        ? current
        : current.direction === "close"
          ? // 卡片滚出视口后在淡出：等淡完再收，不被落地打断。
            current.lost
            ? current
            : null
          : current.arrived
            ? current
            : { ...current, arrived: true },
    );
  }, []);

  const card = viewing ?? (closing && !sealed(stage.card) ? stage.card : null);
  const attr: ViewerFlightAttr | undefined = !stage
    ? undefined
    : stage.kind === "fade-in"
      ? "fade-in"
      : stage.kind === "fade-out"
        ? "fade-out"
        : stage.direction === "close"
          ? "land"
          : stage.kind === "fly" && stage.inPlace
            ? undefined
            : "fly-in";
  return {
    card,
    session,
    attr,
    onPlaced,
    back,
    stop,
    /** 飞行期间与安全模式下，查看区不显示原图。 */
    hideImage: sealed(card) || (!!stage && (stage.kind === "measure" || (stage.kind === "fly" && !fading))),
    /** 墙、侧栏与详情面板退到背景，只在图片飞行时。 */
    dim: flyingIn && !closing,
    windowed: (stage?.kind === "measure" || stage?.kind === "fly") && stage.windowed,
    flier: flying?.to ? (
      <ViewerFlier
        key={`flier:${session}`}
        flight={flying}
        to={flying.to}
        veiled={flying.veiled || sealed(flying.card)}
        fading={fading || !!flying.lost}
        onLanded={landed}
      />
    ) : null,
  };
}

function ViewerFlier<T>({
  flight,
  to,
  veiled,
  fading,
  onLanded,
}: {
  flight: Fly<T>;
  to: FlightRect;
  veiled: boolean;
  fading: boolean;
  onLanded: () => void;
}) {
  const { box, host, direction, radius, src, from, orientation } = flight;
  const opening = direction === "open";
  // A finite return has no anticipation or spring tail. The wall is interactive from the first frame.
  const transition = opening
    ? {
        ...arcSpring.smooth,
        scaleX: { ...arcSpring.smooth, restDelta: 1 / box.width },
        scaleY: { ...arcSpring.smooth, restDelta: 1 / box.height },
      }
    : { type: "tween" as const, duration: arcSpring.snappy.visualDuration, ease: "circOut" as const };
  return (
    <motion.div
      className="viewer-flier"
      data-veiled={veiled}
      data-returning={!opening || undefined}
      data-background={flight.background}
      data-oriented={(!opening && !!orientation) || undefined}
      data-grayscale={flight.grayscale || undefined}
      data-fading={fading || undefined}
      style={{
        left: box.x - host.x,
        top: box.y - host.y,
        width: box.width,
        height: box.height,
        originX: 0,
        originY: 0,
      }}
      initial={{ ...transformTo(box, from ?? box), borderRadius: opening ? radius : "0px" }}
      animate={{ ...transformTo(box, to), borderRadius: opening ? "0px" : radius }}
      transition={transition}
      onAnimationComplete={onLanded}
    >
      {/* 遮蔽中的飞行元素只拿卡片上的缩略图；模糊与遮罩的样式与卡片同一条规则。 */}
      {src && (
        <img src={src} alt="" draggable={false} style={from ? { transform: orientation } : { objectFit: "contain" }} />
      )}
      {src && !opening && orientation && <img src={src} alt="" draggable={false} />}
    </motion.div>
  );
}
