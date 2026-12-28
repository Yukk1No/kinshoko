import { Component, createRef } from "react";
import { intersects } from "./core/motion";
import { tokenMs } from "../ui/motion";
import { useReducedMotion } from "../ui/reducedMotion";

export const HOLD_LIMIT_MS = 1000;
export const IMAGE_LIMIT_MS = 200;
type Props = { viewKey: string; ready: boolean; resetKey: unknown; onHoldingChange: (holding: boolean) => void };

// Inline layout is already in scroll coordinates. Only measure cards without boxes.
function visibleCards(wall: HTMLElement, waiting = false) {
  const view = wall.getBoundingClientRect();
  // A snapshot can use the old layout, but a hidden new wall must not delay input.
  if (waiting && !view.height) return [];
  const top = wall.scrollTop;
  const width = wall.clientWidth || view.width;
  const height = wall.clientHeight || view.height;
  return [...wall.querySelectorAll<HTMLElement>(".card:not([data-leaving=true],.is-arriving)")].filter((card) => {
    const { style } = card;
    const y = parseFloat(style.top);
    const h = parseFloat(style.height);
    if (!Number.isFinite(y + h)) return intersects(card.getBoundingClientRect(), view);
    const x = parseFloat(style.left) || 0;
    return h > 0 && y + h > top && y < top + height && x < width && x + (parseFloat(style.width) || width) > 0;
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
    const img = source.querySelector("img[data-loaded]");
    if (img) picture.append(Object.assign(img.cloneNode(false), { decoding: "async" }));
    if (face.dataset.veiled === "true") continue;
    const fallback = !img && (source.querySelector(".card-error") ?? source.querySelector(".card-placeholder"));
    if (fallback) picture.append(fallback.cloneNode(true));
    const origin = card.querySelector(":scope > .trash-origin-slot");
    if (origin) face.append(origin.cloneNode(true));
    const marks = card.nextElementSibling;
    if (!marks?.matches(".k-marks")) continue;
    const clone = marks.cloneNode(true) as HTMLElement;
    for (const node of clone.querySelectorAll("[data-wall-control], [tabindex], [id]"))
      for (const attr of ["data-wall-control", "tabindex", "id"]) node.removeAttribute(attr);
    canvas.append(clone);
  }
  return copy;
}

export function HeldWall(props: Props) {
  return <Snapshot {...props} reduced={useReducedMotion()} />;
}

class Snapshot extends Component<Props & { reduced: boolean }> {
  private layer = createRef<HTMLDivElement>();
  private held: string | null = null;
  private timer = 0;
  private stopWaiting?: () => void;
  private wall = () => this.layer.current?.parentElement?.querySelector<HTMLElement>("[data-wall-scroller]");

  // The old wall still exists here. Keep the earliest visible copy across rapid switches.
  getSnapshotBeforeUpdate(prev: Props) {
    const { reduced, resetKey, viewKey } = this.props;
    if (reduced || prev.resetKey !== resetKey || this.held !== null || viewKey === prev.viewKey || !prev.ready)
      return null;
    const wall = this.wall();
    return wall?.clientHeight ? snapshot(wall) : null;
  }
  componentDidUpdate(prev: Props, _state: unknown, copy: HTMLElement | null) {
    const { reduced, resetKey, viewKey, ready } = this.props;
    const layer = this.layer.current!;
    if (reduced || prev.resetKey !== resetKey || this.held === viewKey) return this.end();
    if (viewKey !== prev.viewKey) {
      if (copy) {
        delete layer.dataset.fading;
        layer.replaceChildren(copy);
        layer.dataset.over = "";
        this.held = prev.viewKey;
        this.props.onHoldingChange(true);
      }
      if (this.held === null) {
        delete layer.dataset.over;
        return this.end();
      }
      this.stop();
      this.timer = window.setTimeout(this.fade, HOLD_LIMIT_MS);
    }
    if (ready && this.held !== null && !this.stopWaiting) this.awaitImages(!!copy);
  }
  componentWillUnmount = () => this.end();
  private stop() {
    clearTimeout(this.timer);
    this.stopWaiting?.();
    this.stopWaiting = undefined;
  }
  private fade = () => this.end(true);
  private end(fade = false) {
    this.stop();
    const layer = this.layer.current!;
    if (this.held !== null) this.props.onHoldingChange(false);
    this.held = null;
    if (fade) {
      layer.dataset.fading = "";
      this.timer = window.setTimeout(() => this.end(), tokenMs("--t-fast"));
    } else {
      layer.replaceChildren();
      delete layer.dataset.fading;
    }
  }
  private awaitImages(first: boolean) {
    const deadline = window.setTimeout(this.fade, IMAGE_LIMIT_MS);
    let stop: (() => void) | undefined;
    let frame = requestAnimationFrame(() => {
      const wall = this.wall();
      if (!wall) return this.fade();
      const images = visibleCards(wall, true).map((c) =>
        c.querySelector<HTMLImageElement>("img:not(.stack-sheet img)"),
      );
      const pending = () => images.some((img) => img?.isConnected && !img.matches("[data-loaded],[data-failed]"));
      if (!pending()) {
        if (first && images.some((img) => img?.dataset.loaded === "fade")) frame = requestAnimationFrame(this.fade);
        else this.fade();
        return;
      }
      frame = 0;
      const check = () => {
        frame = 0;
        if (!pending()) this.fade();
      };
      const schedule = () => (frame ||= requestAnimationFrame(check));
      const events = new AbortController();
      for (const type of ["load", "error"])
        wall.addEventListener(type, schedule, { capture: true, signal: events.signal });
      const observer = new MutationObserver(schedule);
      observer.observe(wall, { subtree: true, childList: true, attributeFilter: ["data-loaded", "data-failed"] });
      stop = () => {
        events.abort();
        observer.disconnect();
      };
    });
    this.stopWaiting = () => {
      stop?.();
      cancelAnimationFrame(frame);
      clearTimeout(deadline);
    };
  }
  render() {
    return <div ref={this.layer} className="wall-held" aria-hidden="true" inert />;
  }
}
