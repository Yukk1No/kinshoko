import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_GHOSTS, SAFE_REFLOW, SEAL, SealFx, type FxArrival, type FxSource } from "../shell/sealfx";
import { reducedNow, useReducedMotion } from "../ui/reducedMotion";
import type { MasonryWallHandle } from "../wall/core";

const NONE: ReadonlySet<string> = new Set();

/** 墙上某件作品的卡片（一摞时是封面那张）。 */
const cardOf = (scroller: HTMLElement | null, workId: string) =>
  scroller?.querySelector<HTMLElement>(`.pw-card[data-work="${CSS.escape(workId)}"]:not(.is-tray-page)`) ?? null;

/**
 * 订阅墙上安全模式开关的封印与释放演出（#737 定稿的正式落地打磨）。订阅页的规则不变：安全模式开着时 pixiv 标为 R-18 的
 * 作品直接不在墙上（#461，#738 不与图片页的原位遮蔽统一）；这里只给“离开”与“回来”配上图片页同一套演出（`SealFx`）：
 *
 * - 打开：屏幕上的 R-18 卡片模糊到认不出，飞进图标轨上的封印书；它们在起飞那一刻（`SEAL.flyAt`）离开墙。
 * - 关上：作品回到墙上，屏幕上的那几张先藏着，从封印书飞回各自的位置，落定才显示。
 * - 两种情况下墙上其余的卡片都滑到新位置（与图片墙同一条重排曲线），不跳。
 *
 * 减弱动效、没有封印书（单独渲染）、查看器开着或这面墙不是眼下看着的那面（换了去处，墙藏着但还挂着）时不演，
 * 直接藏起或放回；墙变成不在眼前时，正在演的也收掉。返回的 `hideExplicit` 代替 `safe` 决定墙上
 * 有没有 R-18 作品；`arriving` 里的作品卡片先藏着。
 */
export function usePixivSeal({
  safe,
  active,
  scroller,
  wall,
  viewerOpen,
}: {
  safe: boolean;
  /** 这面墙是不是画师眼下看着的那面；藏着的墙卡片仍有尺寸，演出会把 R-18 预览画到当前去处上面。 */
  active: boolean;
  /** 墙的滚动容器（找屏幕上的卡片）。 */
  scroller: () => HTMLElement | null;
  /** 墙：R-18 作品离开、回来时其余卡片滑到新位置。 */
  wall: () => MasonryWallHandle | null;
  /** 查看器开着时不演（同图片墙）。 */
  viewerOpen: () => boolean;
}) {
  const [hideExplicit, setHideExplicit] = useState(safe);
  const [arriving, setArriving] = useState<ReadonlySet<string>>(NONE);
  const fxHost = useRef<HTMLDivElement>(null);
  const fx = useRef<SealFx | null>(null);
  const last = useRef(safe);
  /** 关上安全模式后，作品回到墙上的那次提交之后放飞。 */
  const [releasing, setReleasing] = useState(false);
  const dropTimer = useRef(0);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const f = new SealFx(fxHost.current!);
    fx.current = f;
    return () => {
      fx.current = null;
      f.clear();
      window.clearTimeout(dropTimer.current);
    };
  }, []);
  useEffect(() => {
    if (active) return;
    window.clearTimeout(dropTimer.current);
    fx.current?.clear();
    setArriving(NONE);
    setReleasing(false);
    setHideExplicit(last.current);
  }, [active]);
  useEffect(() => {
    if (!reduced) return;
    fx.current?.clear();
    setArriving(NONE);
  }, [reduced]);

  const onScreenExplicit = useCallback((): (FxSource & { el: HTMLElement })[] => {
    const el = scroller();
    if (!el) return [];
    const view = el.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>(".pw-card[data-explicit]:not(.is-tray-page)")].flatMap((node) => {
      const rect = node.getBoundingClientRect();
      const img = node.querySelector<HTMLImageElement>("img");
      const seen = rect.width > 0 && rect.height > 0 && rect.bottom >= view.top && rect.top <= view.bottom;
      return seen && img ? [{ id: node.dataset.work!, src: img.currentSrc || img.src, rect, el: node }] : [];
    });
  }, [scroller]);

  const landed = useCallback((id: string) => {
    setArriving((set) => {
      if (!set.has(id)) return set;
      const next = new Set(set);
      next.delete(id);
      return next;
    });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在安全模式切换的那次提交里起封印或释放
  useLayoutEffect(() => {
    if (last.current === safe) return;
    last.current = safe;
    window.clearTimeout(dropTimer.current);
    wall()?.scheduleReflow(null);
    const f = fx.current;
    const book = document.querySelector(".seal-book")?.getBoundingClientRect();
    if (!f || !book || !active || viewerOpen() || reducedNow()) {
      f?.clear();
      setArriving(NONE);
      setReleasing(false);
      setHideExplicit(safe);
      return;
    }
    if (safe) {
      setReleasing(false);
      setArriving(NONE);
      const sources = onScreenExplicit();
      if (!sources.length) {
        f.clear();
        setHideExplicit(true);
        return;
      }
      f.seal(sources, book);
      wall()?.scheduleReflow(SAFE_REFLOW.seal);
      // 起飞时离开墙：卡片上的图此时已经模糊到认不出。
      dropTimer.current = window.setTimeout(() => {
        wall()?.prepareReflow();
        setHideExplicit(true);
      }, SEAL.flyAt + 20);
    } else {
      const w = wall();
      w?.scheduleReflow(SAFE_REFLOW.release);
      w?.prepareReflow();
      setHideExplicit(false);
      setReleasing(true);
    }
  }, [safe]);

  // 作品回到墙上之后：屏幕上的那几张从封印书飞回原位，落定才显示。
  useLayoutEffect(() => {
    if (!releasing || hideExplicit) return;
    setReleasing(false);
    if (!active) return;
    const f = fx.current;
    const book = document.querySelector(".seal-book")?.getBoundingClientRect();
    const found = onScreenExplicit().slice(0, MAX_GHOSTS);
    if (!f || !book || !found.length) return;
    const arrivals: FxArrival[] = found.map(({ id, src, rect }) => ({
      id,
      src,
      w: rect.width,
      h: rect.height,
      target: () => {
        const r = cardOf(scroller(), id)?.getBoundingClientRect();
        return r && r.width > 0 ? r : null;
      },
    }));
    setArriving(new Set(arrivals.map((a) => a.id)));
    f.release(arrivals, book, landed);
  }, [releasing, hideExplicit, active, onScreenExplicit, scroller, landed]);

  return { hideExplicit, arriving, fxHost };
}
