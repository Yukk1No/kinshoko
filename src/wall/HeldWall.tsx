import { Component, createRef } from "react";
import { intersects } from "./core/motion";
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

// 卡片在画布中的坐标就是滚动坐标。只为没有排版坐标的节点实测。
function visibleCards(wall: HTMLElement, waiting = false) {
  const view = wall.getBoundingClientRect();
  if (waiting && !view.height) return [];
  const top = wall.scrollTop;
  const width = wall.clientWidth || view.width;
  const height = wall.clientHeight || view.height;
  return [...wall.querySelectorAll<HTMLElement>(".card:not([data-leaving=true],.is-arriving)")].filter((card) => {
    const y = parseFloat(card.style.top);
    const h = parseFloat(card.style.height);
    if (!Number.isFinite(y + h)) return intersects(card.getBoundingClientRect(), view);
    const x = parseFloat(card.style.left) || 0;
    return h > 0 && y + h > top && y < top + height && x < width && x + (parseFloat(card.style.width) || width) > 0;
  });
}

function box(className: string, original?: HTMLElement) {
  const el = document.createElement("div");
  el.className = className;
  if (original) el.style.cssText = original.style.cssText;
  return el;
}

function snapshot(wall: HTMLElement) {
  const cards = visibleCards(wall);
  if (!cards.length) return null;
  const copy = box("wall");
  const canvas = box("wall-canvas");
  if (wall.querySelector(".wall-canvas[data-multi]")) canvas.dataset.multi = "";
  canvas.style.top = `${-wall.scrollTop}px`;
  copy.append(canvas);
  for (const card of cards) {
    const face = box(card.className, card);
    face.ariaSelected = card.ariaSelected;
    face.dataset.veiled = card.dataset.veiled ?? "false";
    canvas.append(face);
    const cover = card.querySelector<HTMLElement>(".stack-cover");
    const picture = cover ? box("stack-cover", cover) : face;
    if (cover) face.append(picture);
    const source = cover ?? card;
    const img = source.querySelector<HTMLImageElement>("img[data-loaded]");
    if (img) {
      const thumb = img.cloneNode(false) as HTMLImageElement;
      thumb.decoding = "async";
      picture.append(thumb);
    } else if (face.dataset.veiled !== "true") {
      const fallback = source.querySelector(".card-error") ?? source.querySelector(".card-placeholder");
      if (fallback) picture.append(fallback.cloneNode(true));
    }
    const marks = card.nextElementSibling;
    if (face.dataset.veiled === "true" || !marks?.matches(".k-marks")) continue;
    const staticMarks = marks.cloneNode(true) as HTMLElement;
    for (const node of staticMarks.querySelectorAll("[data-wall-control], [tabindex], [id]")) {
      node.removeAttribute("data-wall-control");
      node.removeAttribute("tabindex");
      node.removeAttribute("id");
    }
    canvas.append(staticMarks);
  }
  return copy;
}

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
  private stopWaiting?: () => void;
  private deadline = 0;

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
    return wall?.clientHeight ? snapshot(wall) : null;
  }

  componentDidUpdate(prev: Props, _state: unknown, copy: HTMLElement | null) {
    if (this.props.reduced || prev.resetKey !== this.props.resetKey || this.heldView === this.props.viewKey)
      return this.drop();
    if (prev.viewKey !== this.props.viewKey) {
      if (copy) {
        this.drop();
        this.layer.current!.append(copy);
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
    if (this.props.ready && this.heldView !== null && !this.deadline) this.awaitImages(copy !== null);
  }

  componentWillUnmount() {
    this.drop();
  }

  private wall = () => this.layer.current?.parentElement?.querySelector<HTMLElement>("[data-wall-scroller]") ?? null;

  private stop() {
    clearTimeout(this.timer);
    clearTimeout(this.deadline);
    this.deadline = 0;
    this.stopWaiting?.();
    this.stopWaiting = undefined;
    cancelAnimationFrame(this.frame);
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

  private awaitImages(firstFrame: boolean) {
    this.deadline = window.setTimeout(this.fade, IMAGE_LIMIT_MS);
    this.frame = requestAnimationFrame(() => {
      const wall = this.wall();
      if (!wall) return this.fade();
      const images = visibleCards(wall, true).map((card) =>
        card.querySelector<HTMLImageElement>("img:not(.stack-sheet img)"),
      );
      const pending = () =>
        images.some((img) => img?.isConnected && img.dataset.loaded === undefined && img.dataset.failed === undefined);
      if (!pending()) {
        if (firstFrame && images.some((img) => img?.dataset.loaded === "fade"))
          this.frame = requestAnimationFrame(this.fade);
        else this.fade();
        return;
      }
      // 原生事件先于 React 的标记写入。到下一帧再检查，同帧的通知合并一次。
      this.frame = 0;
      const check = () => {
        if (this.frame) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          if (!pending()) this.fade();
        });
      };
      const events = new AbortController();
      for (const type of ["load", "error"])
        wall.addEventListener(type, check, { capture: true, signal: events.signal });
      const observer = new MutationObserver(check);
      observer.observe(wall, { subtree: true, childList: true, attributeFilter: ["data-loaded", "data-failed"] });
      this.stopWaiting = () => {
        events.abort();
        observer.disconnect();
      };
    });
  }

  render() {
    return <div ref={this.layer} className="wall-held" aria-hidden="true" inert />;
  }
}
