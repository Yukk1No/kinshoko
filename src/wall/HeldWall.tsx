import { Component, createRef } from "react";
import { tokenMs } from "../ui/motion";
import { useReducedMotion } from "../ui/reducedMotion";

/** 新结果等这么久还没读到，就不再留旧图：再留下去像是没点上。 */
export const HOLD_LIMIT_MS = 1000;
/** 结果到了以后，最多再等眼前的缩略图这么久。 */
export const IMAGE_LIMIT_MS = 200;

type Props = {
  /** 图片墙的视图键：一变，旧墙卸下、新墙从空开始。 */
  viewKey: string;
  /** 新结果到了（空的、读不出来也算）。 */
  ready: boolean;
  /** 一变（开关安全模式、换分区）当场收掉：留着的是原来的样子。 */
  resetKey: unknown;
  /** 只在副本遮住真墙时暂停输入，开始淡出就放行。 */
  onHoldingChange: (holding: boolean) => void;
};

/** 墙的内部查找格子、定位焦点靠这些标记；照下来的不是真的格子。 */
const MARKS = [
  "id",
  "data-id",
  "data-wall-item",
  "data-wall-scroller",
  "data-wall-control",
  "data-wall-tray",
  "tabindex",
];

/**
 * 换文件夹、图库、查找条件或叠放方式时，把旧墙照下来盖在新墙上，等新图备好再用 --t-fast 淡掉，中间不空白。
 * 照的是 DOM 副本：旧墙照常卸下，它的读取、快捷键与焦点都不留。放在图片墙前面，`wall.css` 靠这个次序压住新墙的入场动画。
 */
export function HeldWall(props: Props) {
  const reduced = useReducedMotion();
  return <Snapshot {...props} reduced={reduced} />;
}

class Snapshot extends Component<Props & { reduced: boolean }> {
  private layer = createRef<HTMLDivElement>();
  private heldView: string | null = null;
  private timer = 0;
  private frame = 0;

  // 旧墙这时还在页面上，提交完就没了。
  getSnapshotBeforeUpdate(prev: Props): HTMLElement | null {
    if (
      this.props.reduced ||
      prev.viewKey === this.props.viewKey ||
      prev.resetKey !== this.props.resetKey ||
      !prev.ready
    )
      return null;
    // 上一面还没露出来就又换了：继续留着更早的那面。
    if (this.heldView !== null) return null;
    const wall = this.wall();
    // 空着的墙不留：上一处的“还没有图”盖在新的一处上，说的不是这里。
    if (!wall?.querySelector(".card") || wall.clientHeight === 0) return null;
    const copy = wall.cloneNode(true) as HTMLElement;
    for (const node of [copy, ...copy.querySelectorAll<HTMLElement>("*")])
      for (const mark of MARKS) node.removeAttribute(mark);
    for (const image of copy.querySelectorAll("img")) image.decoding = "sync";
    copy.style.paddingBottom = getComputedStyle(wall).paddingBottom;
    copy.dataset.top = String(wall.scrollTop);
    return copy;
  }

  componentDidUpdate(prev: Props, _state: unknown, copy: HTMLElement | null) {
    if (this.props.reduced || prev.resetKey !== this.props.resetKey || this.heldView === this.props.viewKey)
      return this.drop();
    if (prev.viewKey !== this.props.viewKey) {
      if (copy) {
        this.drop();
        this.layer.current!.append(copy);
        copy.scrollTop = Number(copy.dataset.top);
        this.layer.current!.dataset.over = "";
        this.heldView = prev.viewKey;
        this.props.onHoldingChange(true);
      }
      this.stop();
      if (this.heldView !== null) this.timer = window.setTimeout(this.fade, HOLD_LIMIT_MS);
      else {
        this.drop();
        delete this.layer.current!.dataset.over;
      }
    }
    if (this.props.ready && this.heldView !== null && !this.frame)
      this.awaitImages(performance.now() + IMAGE_LIMIT_MS, copy !== null);
  }

  componentWillUnmount() {
    this.drop();
  }

  private wall = () => this.layer.current?.parentElement?.querySelector<HTMLElement>("[data-wall-scroller]") ?? null;

  private stop() {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private release() {
    this.stop();
    if (this.heldView === null) return;
    this.heldView = null;
    this.props.onHoldingChange(false);
  }

  private drop = () => {
    this.release();
    this.layer.current?.replaceChildren();
    delete this.layer.current?.dataset.fading;
  };

  private fade = () => {
    this.release();
    this.layer.current!.dataset.fading = "";
    this.timer = window.setTimeout(this.drop, tokenMs("--t-fast"));
  };

  private awaitImages(until: number, firstFrame = false) {
    this.frame = requestAnimationFrame(() => {
      if (performance.now() >= until || !this.pending(firstFrame)) this.fade();
      else this.awaitImages(until);
    });
  }

  /** 只等眼前的主图和叠纸封面，不等装饰衬页或失败的缩略图。 */
  private pending(firstFrame: boolean) {
    const wall = this.wall();
    if (!wall) return false;
    const view = wall.getBoundingClientRect();
    // 新旧墙同帧挂上时，给从透明开始淡入的主图一帧起绘。缓存图直接显示。
    const loaded = firstFrame ? '[data-loaded]:not([data-loaded="fade"])' : "[data-loaded]";
    const pending = wall.querySelectorAll(`.card img:not(${loaded}, [data-failed], .stack-sheet img)`);
    return [...pending].some((img) => {
      const box = img.getBoundingClientRect();
      return box.bottom > view.top && box.top < view.bottom;
    });
  }

  render() {
    return <div ref={this.layer} className="wall-held" aria-hidden="true" inert />;
  }
}
