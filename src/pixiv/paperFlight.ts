import { animate, type AnimationPlaybackControls } from "motion/react";
import { arcSpring } from "../ui/motion";

/**
 * 一张纸从一头变到另一头：画师卡片变成名片（ArtistCardFlight）、搜索框变成左上的结果条（SearchFlight）。
 * 纸面、圆角和那一行字是同一份，跟着走；只有一头才有的内容照到纸上淡出、淡入。真的两头这时透明地待在原位，照常能点。
 */
export type Side = {
  find: () => HTMLElement | null;
  /** 那一行字所在的元素；这一头没有字（Dock 上的搜索图标）时为空，字走到这里就淡掉。 */
  label: string | null;
  /** 字只是 `label` 里的一段（结果条里“搜索「…」”中间的词）。 */
  word?: string;
  /** 这一头照常露着，不藏。 */
  open?: boolean;
  /** 换之前照下的样子：这一头换完就卸下了。 */
  shot?: Shot | null;
};

type Box = { x: number; y: number; width: number; height: number };
type End = { box: Box; name: Box; font: number; radius: number; background: string; shadow: string; blur: string };
export type Shot = { end: End; face: HTMLElement | null };
export type Flight = {
  go: (to: 0 | 1, landed: () => void) => void;
  end: () => void;
  /** 飞着的这张此刻的样子：中途换了去处，下一程从这里起。 */
  shot: () => Shot | null;
};

/** 点的那个按钮跟着旧的一面走了，焦点交给它变成的东西；画师已经把焦点放在别处时不抢。 */
export function takeFocus(to: HTMLElement | null | undefined) {
  const active = document.activeElement;
  if (!to || (active && active !== document.body && !active.closest("[inert]"))) return;
  to.focus({ preventScroll: true });
}

const mix = (a: number, b: number, q: number) => a + (b - a) * q;
/** q 从 a 走到 b 时由 0 到 1，两头不越界。 */
const ramp = (q: number, a: number, b: number) => Math.min(1, Math.max(0, (q - a) / (b - a)));

function wordRange(label: HTMLElement, word: string): Range | null {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const at = walker.currentNode.textContent!.indexOf(word);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(walker.currentNode, at);
    range.setEnd(walker.currentNode, at + word.length);
    return range;
  }
  return null;
}

function appearance(el: HTMLElement, label: HTMLElement | null) {
  const paper = getComputedStyle(el);
  const text = label && getComputedStyle(label);
  return {
    el,
    label,
    inset: text ? Number.parseFloat(text.paddingLeft) || 0 : 0,
    font: text ? Number.parseFloat(text.fontSize) || 1 : Number.NaN,
    radius: Number.parseFloat(paper.borderTopLeftRadius) || 0,
    background: paper.backgroundColor,
    shadow: paper.boxShadow,
    blur: paper.backdropFilter ?? "",
  };
}

type Sample = { el: HTMLElement | null; label: HTMLElement | null; end: End };

/** 一程只缓存纸面与文字范围。换节点时重取，滚动、换行和资料晚到引起的几何变化每帧跟随。 */
function reader(side: Side) {
  let style: ReturnType<typeof appearance> | undefined;
  let range: Range | null = null;
  let content: string | null = null;
  return (host: DOMRect): Sample | null => {
    if (side.shot) return { el: null, label: null, end: side.shot.end };
    const el = side.find();
    if (!el?.isConnected) return null;
    const at = (rect: DOMRect): Box => ({
      x: rect.left - host.left,
      y: rect.top - host.top,
      width: rect.width,
      height: rect.height,
    });
    const box = at(el.getBoundingClientRect());
    if (box.width === 0 || box.y + box.height <= 0 || box.y >= host.height) return null;
    const label = side.label ? el.querySelector<HTMLElement>(side.label) : null;
    if (side.label && !label) return null;
    if (style?.el !== el || style.label !== label) {
      style = appearance(el, label);
      content = null;
    }
    const { inset, font, radius, background, shadow, blur } = style;
    let name: Box = { x: box.x + box.width / 2, y: box.y, width: 0, height: box.height };
    if (label) {
      const line = at(label.getBoundingClientRect());
      name = { ...line, x: line.x + inset, width: line.width - inset * 2 };
      if (side.word && (content !== label.textContent || range?.collapsed)) {
        content = label.textContent;
        range = wordRange(label, side.word);
      }
      const part = range?.getBoundingClientRect?.();
      if (part) {
        const x = part.left - host.left;
        name = { ...name, x, width: Math.min(part.width, line.x + line.width - x) };
      }
    }
    return { el, label, end: { box, name, font, radius, background, shadow, blur } };
  };
}

export function measure(side: Side, host: DOMRect): End | null {
  return reader(side)(host)?.end ?? null;
}

/** 照下只有这一头才有的内容，字留空。 */
function portray(side: Side, el: HTMLElement | null): HTMLElement | null {
  if (!el || side.open) return null;
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  const copy = el.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...copy.querySelectorAll<HTMLElement>("*")])
    for (const attr of ["id", "data-user-id", "data-flying", "role", "tabindex", "aria-label"])
      node.removeAttribute(attr);
  // 纸面由飞着的这张自己画，照来的只留内容。
  Object.assign(copy.style, {
    width: `${width}px`,
    height: `${height}px`,
    maxWidth: "none",
    background: "none",
    backdropFilter: "none",
    boxShadow: "none",
    opacity: "1",
    transform: "none",
  });
  copy.dataset.face = "";
  const label = side.label ? copy.querySelector<HTMLElement>(side.label) : null;
  const range = label && side.word ? wordRange(label, side.word) : null;
  if (range) {
    const gap = document.createElement("span");
    range.surroundContents(gap);
    gap.style.visibility = "hidden";
  } else if (label) label.style.visibility = "hidden";
  return copy;
}

export function shoot(side: Side, host: HTMLElement): Shot | null {
  const sample = reader(side)(host.getBoundingClientRect());
  return sample && { end: sample.end, face: portray(side, sample.el) };
}

/** `q` 从 0（`a`）走到 1（`b`）。中途掉头从当前的 `q` 走回去。 */
export function startFlight(host: HTMLElement, a: Side, b: Side, text: string | null, start: 0 | 1): Flight | null {
  const frame = () => host.getBoundingClientRect();
  const readA = reader(a);
  const readB = reader(b);
  let small: End | undefined;
  let large: End | undefined;

  const plate = document.createElement("div");
  plate.className = "pw-flight-plate";
  const label = document.createElement("span");
  label.className = "pw-flight-name k-name";
  const faces = new Map<Side, HTMLElement>();
  /** 到用得着时才照，照的是那时的样子。 */
  const face = (side: Side, sample: Sample | null, wanted: boolean) => {
    if (!wanted || faces.has(side)) return faces.get(side);
    return side.shot ? side.shot.face : portray(side, sample?.el ?? null);
  };
  const marked = new Set<HTMLElement>();
  const hide = (side: Side, el: HTMLElement | null | undefined) => {
    if (!el || side.open || el.dataset.flying !== undefined) return;
    el.dataset.flying = "";
    marked.add(el);
  };

  let shadow: string | undefined;
  let blur: string | undefined;
  let fontSize: number | undefined;
  const draw = (q: number) => {
    const rect = frame();
    const first = readA(rect);
    const second = readB(rect);
    // 已经卸下的那头用最后量到的位置。补拍要读 offsetWidth / offsetHeight，也放在写入之前。
    small = first?.end ?? small;
    large = second?.end ?? large;
    if (!small || !large) return false;
    const from = small;
    const to = large;
    const faceA = face(a, first, q < 0.4);
    const faceB = face(b, second, q > 0.6);
    const title = text ?? second?.label?.textContent ?? first?.label?.textContent;
    const box = (key: keyof Box) => mix(from.box[key], to.box[key], q);
    const [x, y] = [box("x"), box("y")];
    const share = ramp(q, 0, 1) * 100;
    // 没有字的那一头是个图标，不是纸：纸一路保持原样，快到时才收进图标里。
    const [paperA, paperB] = [a.label ? from : to, b.label ? to : from];
    const landing = (a.label ? 1 : ramp(q, 0, 0.3)) * (b.label ? 1 : 1 - ramp(q, 0.7, 1));
    Object.assign(plate.style, {
      transform: `translate(${x}px, ${y}px)`,
      width: `${box("width")}px`,
      height: `${box("height")}px`,
      borderRadius: `${mix(from.radius, to.radius, q)}px`,
      background: `color-mix(in srgb, ${paperB.background} ${share}%, ${paperA.background})`,
      opacity: String(landing),
    });
    const nextShadow = q < 0.5 ? paperA.shadow : paperB.shadow;
    if (shadow !== nextShadow) {
      shadow = nextShadow;
      plate.style.boxShadow = shadow;
    }
    if (blur !== paperA.blur) {
      blur = paperA.blur;
      plate.style.backdropFilter = blur;
    }
    // 字是同一行：按大的那头排，缩放到此刻的大小，不换成另一份。
    const [fontA, fontB] = [from.font || to.font, to.font || from.font];
    const font = Math.max(fontA, fontB);
    const scale = mix(fontA, fontB, q) / font;
    const left = mix(from.name.x, to.name.x, q);
    const middle = mix(from.name.y + from.name.height / 2, to.name.y + to.name.height / 2, q);
    if (title && title !== label.textContent) label.textContent = title;
    if (fontSize !== font) {
      fontSize = font;
      label.style.fontSize = `${font}px`;
    }
    // 去往没有字的那一头时照原来的宽，走着淡掉。
    const width = mix(a.label ? from.name.width : to.name.width, b.label ? to.name.width : from.name.width, q);
    label.style.width = `${Math.ceil(width / scale)}px`;
    label.style.transform = `translate(${left - x}px, ${middle - y}px) scale(${scale}) translateY(-50%)`;
    // 别的内容跟着字走，不会被还在路上的字压住。
    const place = (side: Side, end: End, copy: HTMLElement | null | undefined, opacity: number) => {
      if (!copy) return;
      if (!faces.has(side)) {
        plate.prepend(copy);
        faces.set(side, copy);
      }
      copy.style.opacity = String(opacity);
      const nameTop = end.name.y + end.name.height / 2 - end.box.y;
      copy.style.transform = `translate(${left - x - (end.name.x - end.box.x)}px, ${middle - y - nameTop}px)`;
    };
    hide(a, first?.el);
    hide(b, second?.el);
    place(a, from, faceA, 1 - ramp(q, 0, 0.35));
    place(b, to, faceB, ramp(q, 0.65, 1));
    return true;
  };

  plate.append(label);
  let q: number = start;
  let playing: AnimationPlaybackControls | null = null;
  const end = () => {
    playing?.stop();
    playing = null;
    plate.remove();
    for (const el of marked) delete el.dataset.flying;
  };
  if (!draw(q)) return null;
  host.append(plate);
  return {
    end,
    shot() {
      const at = measure({ find: () => plate, label: ".pw-flight-name" }, frame());
      if (!at) return null;
      return { end: { ...at, font: mix(small!.font || large!.font, large!.font || small!.font, q) }, face: null };
    },
    go(to, landed) {
      playing?.stop();
      playing = animate(q, to, {
        ...arcSpring.smooth,
        onUpdate: (value) => {
          q = value;
          draw(value);
        },
        onComplete: () => {
          end();
          landed();
        },
      });
    },
  };
}
