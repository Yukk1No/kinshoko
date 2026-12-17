// 安全模式的封印与释放（#27，原型 sealfx）。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { MAX_GHOSTS, SAFE_REFLOW, SEAL, SealFx, type FxArrival, type FxSource } from "../shell/sealfx";
import { safeTiming } from "../shell/safeTiming";
import { reducedNow, useReducedMotion } from "../ui/reducedMotion";
import type { MasonryWallHandle } from "./core";
import { findCardElement, RELEASE_WAIT, type BrowserCard } from "./wallShared";

export function useSealRelease({
  safeMode,
  cards,
  setCards,
  coreRef,
  shownCards,
  sealDrop,
  viewerOpen,
  releasePage,
}: {
  safeMode: boolean;
  cards: BrowserCard[];
  setCards: Dispatch<SetStateAction<BrowserCard[]>>;
  coreRef: RefObject<MasonryWallHandle | null>;
  shownCards: MutableRefObject<BrowserCard[]>;
  sealDrop: MutableRefObject<number>;
  viewerOpen: boolean;
  releasePage: MutableRefObject<boolean>;
}) {
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;
  useEffect(() => {
    if (safeMode) {
      setRevealed((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const adultIds = new Set<string>();
    for (const c of cards) {
      if (c.adult) adultIds.add(c.id);
      if (c.set) {
        for (const page of c.set.pages) {
          if (page.adult) adultIds.add(page.id);
        }
      }
    }
    const prev = revealedRef.current;
    let unchanged = adultIds.size === prev.size;
    if (unchanged) {
      for (const id of adultIds) {
        if (!prev.has(id)) {
          unchanged = false;
          break;
        }
      }
    }
    if (unchanged) return;
    const frame = requestAnimationFrame(() => setRevealed(adultIds));
    return () => cancelAnimationFrame(frame);
  }, [cards, safeMode]);

  const fx = useRef<SealFx | null>(null);
  const [arriving, setArriving] = useState<ReadonlySet<string>>(new Set());
  const lastSafe = useRef(safeMode);
  const releaseDue = useRef(0);
  const reduced = useReducedMotion();
  const landed = useCallback(
    (id: string) => {
      findCardElement(coreRef.current?.scroller(), id)?.classList.remove("is-arriving");
      setArriving((s) => {
        if (!s.has(id)) return s;
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    },
    [coreRef],
  );
  // 图库隐藏时墙仍挂着，挂在 body 的演出层随图库一起退场，迟到的回包也不再起飞。
  const fxHost = useCallback((host: HTMLDivElement | null) => {
    if (!host) return;
    const f = new SealFx(host);
    fx.current = f;
    return () => {
      releaseDue.current = 0;
      fx.current = null;
      f.clear();
    };
  }, []);
  useEffect(() => {
    if (!reduced) return;
    fx.current?.clear();
    releaseDue.current = 0;
    setArriving(new Set());
  }, [reduced]);

  const onScreen = () => {
    const el = coreRef.current?.scroller();
    if (!el) return [];
    const view = el.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>(".card")].flatMap((node) => {
      const rect = node.getBoundingClientRect();
      const img = node.querySelector<HTMLImageElement>(":scope > img, :scope > .stack-cover > img");
      const seen = rect.width > 0 && rect.height > 0 && rect.bottom >= view.top && rect.top <= view.bottom;
      return seen && img ? [{ id: node.dataset.id!, src: img.currentSrc || img.src, rect }] : [];
    });
  };
  const onScreenAdult = () => {
    const adult = new Set(cards.filter((c) => c.adult).map((c) => c.id));
    return onScreen().filter((c) => adult.has(c.id));
  };
  const book = () => document.querySelector(".seal-book")?.getBoundingClientRect();
  const releaseOnScreen = (f: SealFx, b: DOMRect) => {
    const arrivals: FxArrival[] = onScreenAdult()
      .slice(0, MAX_GHOSTS)
      .map(({ id, src, rect }) => ({
        id,
        src,
        w: rect.width,
        h: rect.height,
        target: () => {
          const r = findCardElement(coreRef.current?.scroller(), id)?.getBoundingClientRect();
          return r && r.width > 0 ? r : null;
        },
      }));
    if (!arrivals.length) return;
    safeTiming.mark("release-animation-start");
    setArriving(new Set(arrivals.map((a) => a.id)));
    f.release(arrivals, b, landed);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在安全模式切换的那次提交里起封印或释放
  useLayoutEffect(() => {
    if (lastSafe.current === safeMode) return;
    lastSafe.current = safeMode;
    releaseDue.current = 0;
    const sealing = sealDrop.current !== 0;
    cancelAnimationFrame(sealDrop.current);
    sealDrop.current = 0;
    coreRef.current?.scheduleReflow(null);
    const f = fx.current;
    const b = book();
    if (!b || viewerOpen || reducedNow()) {
      f?.clear();
      setArriving(new Set());
      if (safeMode && shownCards.current.some((c) => c.adult)) setCards((current) => current.filter((c) => !c.adult));
      return;
    }
    if (!safeMode && sealing) {
      if (f) releaseOnScreen(f, b);
      return;
    }
    coreRef.current?.scheduleReflow({
      ...(safeMode ? SAFE_REFLOW.seal : SAFE_REFLOW.release),
      expiresIn: RELEASE_WAIT,
    });
    if (safeMode) {
      // 隐藏时没有演出层，卡片仍按原来的节奏让位，切回来时不会提前跳动。
      f?.seal(onScreenAdult() satisfies FxSource[], b);
      setArriving(new Set());
      const dropAt = performance.now() + SEAL.flyAt + 20;
      const drop = () => {
        if (performance.now() < dropAt) {
          sealDrop.current = requestAnimationFrame(drop);
          return;
        }
        sealDrop.current = 0;
        if (!shownCards.current.some((c) => c.adult)) {
          coreRef.current?.scheduleReflow(null);
          return;
        }
        coreRef.current?.prepareReflow();
        setCards((current) => current.filter((c) => !c.adult));
      };
      sealDrop.current = requestAnimationFrame(drop);
    } else if (f) {
      releaseDue.current = performance.now() + RELEASE_WAIT;
      releasePage.current = false;
    }
  }, [safeMode]);
  return { revealed, arriving, fxHost, fx, releaseDue, book, releaseOnScreen };
}

export function useReleaseLanding({
  releaseDue,
  safeMode,
  cards,
  coreRef,
  releasePage,
  fx,
  book,
  viewerOpen,
  releaseOnScreen,
}: {
  releaseDue: MutableRefObject<number>;
  safeMode: boolean;
  cards: BrowserCard[];
  coreRef: RefObject<MasonryWallHandle | null>;
  releasePage: MutableRefObject<boolean>;
  fx: MutableRefObject<SealFx | null>;
  book: () => DOMRect | undefined;
  viewerOpen: boolean;
  releaseOnScreen: (f: SealFx, b: DOMRect) => void;
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: 卡片变化时检查释放落点
  useLayoutEffect(() => {
    const due = releaseDue.current;
    const width = coreRef.current?.scroller()?.clientWidth ?? 0;
    if (!due || safeMode || !cards.length || !width) return;
    if (performance.now() <= due && !releasePage.current) return;
    releaseDue.current = 0;
    if (!cards.some((c) => c.adult)) return;
    const f = fx.current;
    const b = book();
    if (!f || !b || performance.now() > due || viewerOpen || reducedNow()) return;
    releaseOnScreen(f, b);
  }, [cards]);
}
