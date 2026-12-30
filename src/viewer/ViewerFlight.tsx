import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useState, type RefObject } from "react";
import { motion } from "motion/react";
import { arcSpring, tokenMs } from "../ui/motion";
import { useReducedMotion } from "../ui/reducedMotion";
import type { ViewerBackground } from "../bindings/ViewerBackground";
import type { FlightRect, LocateTile, TileAnchor } from "./tileAnchor";

export type { FlightRect } from "./tileAnchor";
export { tokenMs };
export type Openable = { id: string };
export type ViewerPlaced = {
  rect: FlightRect;
  src: string | null;
  settled: boolean;
  manual?: boolean;
  focus?: boolean;
  background?: ViewerBackground;
  orientation?: string;
  grayscale?: boolean;
};
export type ViewerFlightAttr = "fly-in" | "land" | "fade-in" | "fade-out";

const sameRect = (a: FlightRect, b: FlightRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

type Flight = TileAnchor & { box: FlightRect; host: DOMRect; src: string };
type Stage<T> = {
  card: T;
  phase: "measure" | "retry" | "fly" | "lost" | "fade";
  bitmap?: ViewerPlaced | null;
  flight?: Flight;
  inPlace?: boolean;
  arrived?: boolean;
  fadeMs?: number;
};
type Options<T> = {
  viewing: T | null;
  isSealed: (card: T) => boolean;
  locate: LocateTile;
  frame: RefObject<HTMLElement | null>;
  instant: boolean;
  appear?: boolean;
  scopeKey: unknown;
};

export function useViewerFlight<T extends Openable>(options: Options<T>) {
  const { viewing, isSealed, locate, frame, instant, appear, scopeKey } = options;
  const animated = !useReducedMotion() && !instant;
  const id = viewing?.id;
  const [prev, remember] = useState({ id: appear ? undefined : id, scopeKey, session: 0 });
  const [stage, setStage] = useState<Stage<T> | null>(null);
  const [pending, setPending] = useState<Stage<T> | null>(null);
  const opening = !!viewing;
  const { phase, bitmap, flight, arrived, inPlace, fadeMs } = stage ?? {};
  const card = viewing ?? stage?.card ?? null;
  const sealed = !!card && isSealed(card);

  // Only an explicit back can retain a closed card. Switching images skips the flight.
  if (prev.id !== id || prev.scopeKey !== scopeKey) {
    const enter = viewing && prev.id === undefined;
    remember({ id, scopeKey, session: prev.session + (enter ? 1 : 0) });
    setPending(null);
    setStage(
      enter && animated
        ? { card: viewing, phase: "measure" }
        : !viewing && animated && prev.scopeKey === scopeKey
          ? pending
          : null,
    );
  } else if (stage && (!animated || (!opening && sealed))) setStage(null);

  const back = useCallback(
    (image: ViewerPlaced | null) => {
      if (!viewing) return;
      // The focus portal remounts the flier. Capture its position before restoring the wall.
      const rect = image?.focus && frame.current?.querySelector(".viewer-flier")?.getBoundingClientRect();
      setPending({
        card: viewing,
        phase: "measure",
        bitmap: image && rect ? { ...image, rect } : image,
        flight: image?.focus ? undefined : flight,
      });
    },
    [viewing, frame, flight],
  );
  const onPlaced = useCallback(
    (next: ViewerPlaced) => {
      setStage((s) => {
        if (!s || s.card.id !== id || s.phase === "fade") return s;
        if (next.manual) return null;
        const b = s.bitmap;
        const sameImage = b && b.src === next.src && b.settled === next.settled && b.grayscale === next.grayscale;
        const sameStyle = b && b.orientation === next.orientation && b.background === next.background;
        return sameImage && sameStyle && sameRect(b.rect, next.rect) ? s : { ...s, bitmap: next };
      });
    },
    [id],
  );
  const stop = useCallback(() => {
    setPending(null);
    setStage(null);
  }, []);

  const measure = useEffectEvent((key: string) => {
    const tile = locate(key);
    const host = tile && frame.current?.getBoundingClientRect();
    return tile && host ? { ...tile, host } : null;
  });
  useLayoutEffect(() => {
    if (!stage || (phase !== "measure" && phase !== "retry")) return;
    const target = measure(stage.card.id);
    // Focus restoration can mount a virtual tile in this same layout pass.
    if (!target && !opening && phase === "measure") return setStage({ ...stage, phase: "retry" });
    if (!target) {
      const fadeMs = opening ? undefined : tokenMs("--t");
      setStage((s) => (s && (opening || fadeMs) ? { card: s.card, phase: "fade", fadeMs } : null));
      return;
    }
    if (phase === "retry" && document.activeElement === document.body) target.el.focus({ preventScroll: true });
    const resume = flight && !target.veiled && !bitmap?.orientation;
    const box = resume ? flight.box : target.rect;
    const src = resume ? flight.src : (!opening && !target.veiled && bitmap?.src) || target.thumbUrl;
    setStage((s) => s && { ...s, phase: "fly", flight: { ...target, box, src } });
  }, [stage, phase, opening, flight, bitmap]);

  const el = phase === "lost" ? undefined : flight?.el;
  const following = !opening && phase === "fly" && el;
  const follow = useEffectEvent((event?: Event) => {
    if (!following || !flight || !stage) return;
    const node = event?.target;
    if (node instanceof Node && node !== document && !node.contains(following)) return;
    const target = measure(stage.card.id);
    const { leaving, veiled } = following.dataset;
    if (leaving === "true" || (!flight.veiled && (veiled === "true" || target?.veiled))) return stop();
    if (!target) return setStage((s) => (s?.phase === "fly" ? { ...s, phase: "lost" } : s));
    const { rect, host, el } = target;
    const moved = host.x !== flight.host.x || host.y !== flight.host.y || !sameRect(flight.rect, rect);
    if (el === following && !moved) return;
    setStage((s) => (s?.phase === "fly" ? { ...s, flight: { ...flight, rect, host, el } } : s));
  });
  useLayoutEffect(() => {
    if (!el) return;
    el.dataset.flying = "";
    return () => {
      delete el.dataset.flying;
    };
  }, [el]);
  useLayoutEffect(() => {
    if (!following) return;
    const resize = new ResizeObserver(() => follow());
    resize.observe(following);
    if (frame.current) resize.observe(frame.current);
    const visibility = new MutationObserver(() => follow());
    visibility.observe(following, { attributeFilter: ["data-veiled", "data-leaving", "data-wall-item"] });
    document.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    return () => {
      resize.disconnect();
      visibility.disconnect();
      window.removeEventListener("resize", follow);
      document.removeEventListener("scroll", follow, true);
    };
  }, [following, frame]);

  // Visual arrival unlocks controls. The preview covers the stage until both gates pass.
  const released = opening && arrived && bitmap?.settled && !sealed;
  const fading = phase === "lost" || released;
  const dim = opening && phase === "fly" && !inPlace && !arrived;
  useEffect(() => {
    const delay = fading ? tokenMs("--t-fast") : dim ? arcSpring.smooth.visualDuration * 1000 : fadeMs;
    if (delay === undefined) return;
    const handle = window.setTimeout(() => {
      setStage((s) => (s && s.flight === flight ? (dim ? { ...s, inPlace: true } : null) : s));
    }, delay);
    return () => window.clearTimeout(handle);
  }, [fading, fadeMs, dim, flight]);
  const landed = () =>
    setStage((s) =>
      s?.phase !== "fly" || s.flight !== flight || s.arrived ? s : opening ? { ...s, arrived: true } : null,
    );
  const fade = phase === "fade";
  let attr: ViewerFlightAttr | undefined;
  if (fade) attr = opening ? "fade-in" : "fade-out";
  else if (stage && !opening) attr = "land";
  else if (stage && !inPlace && !arrived) attr = "fly-in";

  function renderFlier(flight: Flight) {
    const { box, host, radius, rect, src } = flight;
    const veiled = flight.veiled || sealed;
    const orientation = !opening && veiled ? undefined : bitmap?.orientation;
    const from = opening ? box : bitmap?.rect;
    const to = opening ? bitmap?.rect : rect;
    if (!to) return null;
    const { x, y, width, height } = box;
    const style = from ? { transform: orientation } : { objectFit: "contain" as const };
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
        key={prev.session}
        className="viewer-flier"
        data-veiled={veiled}
        data-returning={!opening || undefined}
        data-background={bitmap?.background}
        data-oriented={(!opening && !!orientation) || undefined}
        data-grayscale={bitmap?.grayscale || undefined}
        data-fading={fading || undefined}
        style={{ left: x - host.x, top: y - host.y, width, height, originX: 0, originY: 0 }}
        initial={{ ...transformTo(box, from ?? box), borderRadius: opening ? radius : "0px" }}
        animate={{ ...transformTo(box, to), borderRadius: opening ? "0px" : radius }}
        transition={transition}
        onAnimationComplete={landed}
      >
        {/* 遮蔽中的飞行元素只拿卡片上的缩略图；模糊与遮罩的样式与卡片同一条规则。 */}
        {src && <img src={src} alt="" draggable={false} style={style} />}
        {src && !opening && orientation && <img src={src} alt="" draggable={false} />}
      </motion.div>
    );
  }
  return {
    card,
    session: prev.session,
    attr,
    dim,
    onPlaced,
    back,
    stop,
    hideImage: sealed || (!!stage && !fade && !released),
    windowed: !opening && bitmap?.focus,
    flier: flight && renderFlier(flight),
  };
}

const transformTo = (box: FlightRect, rect: FlightRect) => ({
  x: rect.x - box.x,
  y: rect.y - box.y,
  scaleX: rect.width / box.width,
  scaleY: rect.height / box.height,
});
