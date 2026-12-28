// 安全模式的封印与释放（#27，原型 sealfx）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject, RefObject } from "react";
import { SAFE_REFLOW, sealBook as book, type SealFx, useSealLayer, visibleTargets } from "../shell/sealfx";
import { safeTiming } from "../shell/safeTiming";
import { reducedNow, useReducedMotion } from "../ui/reducedMotion";
import type { MasonryWallHandle } from "./core";
import { RELEASE_WAIT, type BrowserCard } from "./wallShared";
import type { WallStore } from "./wallResults";

function unchanged(ids: Set<string>, prev: ReadonlySet<string>) {
  if (ids.size !== prev.size) return false;
  for (const id of ids) if (!prev.has(id)) return false;
  return true;
}

type WallSeal = {
  safeMode: boolean;
  cards: BrowserCard[];
  store: WallStore;
  coreRef: RefObject<MasonryWallHandle | null>;
  sealDrop: MutableRefObject<number>;
  viewerOpen: boolean;
  releasePage: MutableRefObject<boolean>;
};

export function useSealRelease({ safeMode, cards, store, coreRef, sealDrop, viewerOpen, releasePage }: WallSeal) {
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const current = useRef(revealed);
  current.current = revealed;
  useEffect(() => {
    const prev = current.current;
    if (safeMode) {
      if (prev.size) setRevealed(new Set());
      return;
    }
    const ids = new Set<string>();
    for (const c of cards) {
      if (c.adult) ids.add(c.id);
      if (c.set) for (const page of c.set.pages) if (page.adult) ids.add(page.id);
    }
    if (unchanged(ids, prev)) return;
    const frame = requestAnimationFrame(() => setRevealed(ids));
    return () => cancelAnimationFrame(frame);
  }, [cards, safeMode]);

  const lastSafe = useRef(safeMode);
  const releaseDue = useRef(0);
  const { fx, fxHost, arriving, reset, release } = useSealLayer(releaseDue);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!reduced) return;
    fx.current?.clear();
    releaseDue.current = 0;
  }, [reduced, fx]);

  const onScreenAdult = () => {
    const ids = new Set<string>();
    for (const card of cards) if (card.adult) ids.add(card.id);
    return visibleTargets(coreRef.current?.scroller(), ".card", "id", ":scope > img, :scope > .stack-cover > img", ids);
  };
  const releaseOnScreen = (f: SealFx, b: DOMRect) => {
    const targets = onScreenAdult();
    if (targets.length) safeTiming.mark("release-animation-start");
    release(f, targets, b);
  };

  const dropAdult = () => store.update(({ cards }) => ({ cards: cards.filter((c) => !c.adult) }));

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
    const b = !viewerOpen && !reducedNow() && book();
    if (!b) {
      f?.clear();
      reset();
      if (safeMode && store.now().cards.some((c) => c.adult)) dropAdult();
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
      f?.seal(onScreenAdult(), b);
      reset();
      const dropAt = performance.now() + SAFE_REFLOW.seal.delay;
      const drop = () => {
        if (performance.now() < dropAt) {
          sealDrop.current = requestAnimationFrame(drop);
          return;
        }
        sealDrop.current = 0;
        if (!store.now().cards.some((c) => c.adult)) {
          coreRef.current?.scheduleReflow(null);
          return;
        }
        coreRef.current?.prepareReflow();
        dropAdult();
      };
      sealDrop.current = requestAnimationFrame(drop);
    } else if (f) {
      releaseDue.current = performance.now() + RELEASE_WAIT;
      releasePage.current = false;
    }
  }, [safeMode]);
  return { revealed, arriving, fxHost, fx, releaseDue, book, releaseOnScreen };
}

type Landing = Omit<WallSeal, "sealDrop" | "store"> &
  Pick<ReturnType<typeof useSealRelease>, "releaseDue" | "fx" | "book" | "releaseOnScreen">;

export function useReleaseLanding(landing: Landing) {
  const { releaseDue, safeMode, cards, coreRef, releasePage, fx, book, viewerOpen, releaseOnScreen } = landing;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 卡片变化时检查释放落点
  useLayoutEffect(() => {
    const due = releaseDue.current;
    if (!due || safeMode || !cards.length || !coreRef.current?.scroller()?.clientWidth) return;
    if (performance.now() <= due && !releasePage.current) return;
    releaseDue.current = 0;
    const f = fx.current;
    if (!f || performance.now() > due || viewerOpen || reducedNow() || !cards.some((c) => c.adult)) return;
    const b = book();
    if (b) releaseOnScreen(f, b);
  }, [cards]);
}
