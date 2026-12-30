import { Component, createRef } from "react";
import { intersects } from "./core/motion";
import { useHeldView } from "./useHeldView";
import { useReducedMotion } from "../ui/reducedMotion";

export { HOLD_LIMIT_MS } from "./useHeldView";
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
  const { viewKey, resetKey, ready, onHoldingChange } = props;
  const handoff = useHeldView(viewKey, resetKey, ready ? { key: viewKey } : null, ready, {
    cancel: useReducedMotion(),
    defer: true,
  });
  return <Snapshot {...handoff} viewKey={viewKey} onHoldingChange={onHoldingChange} />;
}

type SnapshotProps = ReturnType<typeof useHeldView> & Pick<Props, "viewKey" | "onHoldingChange">;

class Snapshot extends Component<SnapshotProps> {
  private layer = createRef<HTMLDivElement>();
  private stopWaiting?: () => void;
  private wall = () => this.layer.current?.parentElement?.querySelector<HTMLElement>("[data-wall-scroller]");

  getSnapshotBeforeUpdate(prev: SnapshotProps) {
    if (!this.props.held || prev.held === this.props.held) return null;
    const wall = this.wall();
    return wall?.clientHeight ? snapshot(wall) : null;
  }
  componentDidUpdate(prev: SnapshotProps, _state: unknown, copy: HTMLElement | null) {
    const { held, fading, viewKey, wait, onHoldingChange, discard } = this.props;
    const layer = this.layer.current!;
    if (!wait || viewKey !== prev.viewKey) this.stop();
    if (prev.held && !prev.fading && (!held || fading) && layer.hasChildNodes()) onHoldingChange(false);
    if (!held) {
      layer.replaceChildren();
      if (viewKey !== prev.viewKey) delete layer.dataset.over;
      return;
    }
    if (held !== prev.held) {
      if (!copy) {
        layer.replaceChildren();
        delete layer.dataset.over;
        return discard();
      }
      layer.replaceChildren(copy);
      layer.dataset.over = "";
      onHoldingChange(true);
    }
    if (wait && !this.stopWaiting) this.awaitImages(!!copy);
  }
  componentWillUnmount() {
    this.stop();
    if (this.props.held && !this.props.fading) this.props.onHoldingChange(false);
  }
  private stop() {
    this.stopWaiting?.();
    this.stopWaiting = undefined;
  }
  private awaitImages(first: boolean) {
    const { fade } = this.props;
    const deadline = window.setTimeout(fade, IMAGE_LIMIT_MS);
    let stop: (() => void) | undefined;
    let frame = requestAnimationFrame(() => {
      const wall = this.wall();
      if (!wall) return fade();
      const images = visibleCards(wall, true).map((c) =>
        c.querySelector<HTMLImageElement>("img:not(.stack-sheet img)"),
      );
      const pending = () => images.some((img) => img?.isConnected && !img.matches("[data-loaded],[data-failed]"));
      if (!pending()) {
        if (first && images.some((img) => img?.dataset.loaded === "fade")) frame = requestAnimationFrame(fade);
        else fade();
        return;
      }
      frame = 0;
      const check = () => {
        frame = 0;
        if (!pending()) fade();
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
    return (
      <div
        ref={this.layer}
        className="wall-held"
        data-fading={this.props.fading ? "" : undefined}
        aria-hidden="true"
        inert
      />
    );
  }
}
