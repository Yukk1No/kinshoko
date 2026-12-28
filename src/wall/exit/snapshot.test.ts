import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExitFx, renderCardSnapshotCanvas } from "./index";

type DrawOp = { kind: string; filter: string; alpha: number; fillStyle: string };

function makeFake2D(ops: DrawOp[]): CanvasRenderingContext2D {
  const ctx = {
    filter: "none",
    globalAlpha: 1,
    fillStyle: "",
    save: () => {},
    restore: () => {
      ctx.filter = "none";
      ctx.globalAlpha = 1;
    },
    scale: () => {},
    beginPath: () => {},
    closePath: () => {},
    rect: () => {},
    moveTo: () => {},
    lineTo: () => {},
    clip: () => {},
    fillRect: () =>
      ops.push({ kind: "fillRect", filter: ctx.filter, alpha: ctx.globalAlpha, fillStyle: String(ctx.fillStyle) }),
    drawImage: () =>
      ops.push({ kind: "drawImage", filter: ctx.filter, alpha: ctx.globalAlpha, fillStyle: String(ctx.fillStyle) }),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

function rectOf(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("snapshot 与离场层边界回归（PR #1222）", () => {
  let ops2d: DrawOp[];
  let origDpr: PropertyDescriptor | undefined;

  beforeEach(() => {
    document.body.innerHTML = "";
    ops2d = [];
    origDpr = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => false,
    }));

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (kind: string) {
      if (kind === "2d") return makeFake2D(ops2d);
      return null;
    } as unknown as HTMLCanvasElement["getContext"]);

    HTMLElement.prototype.animate = vi.fn(() => {
      return { cancel: vi.fn(), onfinish: null } as unknown as Animation;
    });
  });

  afterEach(() => {
    if (origDpr) {
      Object.defineProperty(window, "devicePixelRatio", origDpr);
    } else {
      Reflect.deleteProperty(window, "devicePixelRatio");
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("高 DPI 下 veiled 模糊与 placeholder 模糊均按 backing-store 倍率缩放（dpr=2 与 dpr=3）", () => {
    const readyImg = document.createElement("img");
    Object.defineProperty(readyImg, "complete", { value: true });
    Object.defineProperty(readyImg, "naturalWidth", { value: 240 });
    Object.defineProperty(readyImg, "naturalHeight", { value: 300 });

    class ReadyPlaceholderImage {
      src = "";
      complete = true;
      naturalWidth = 64;
      naturalHeight = 64;
    }
    vi.stubGlobal("Image", ReadyPlaceholderImage);

    for (const [dpr, expectedVeiledBlur, expectedPlaceholderBlur] of [
      [2, "blur(28px)", "blur(24px)"],
      [3, "blur(42px)", "blur(36px)"],
    ] as const) {
      Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });

      ops2d.length = 0;
      renderCardSnapshotCanvas({
        width: 240,
        height: 300,
        radius: 8,
        cornerExponent: 2,
        cardCss: "rgb(220, 219, 216)",
        veilCss: "rgb(43, 39, 71)",
        img: readyImg,
        veiled: true,
        placeholderUrl: null,
      });
      const veiledDraw = ops2d.find((op) => op.kind === "drawImage");
      expect(veiledDraw?.filter).toBe(expectedVeiledBlur);
      const veilFill = ops2d.find((op) => op.kind === "fillRect" && op.alpha === 0.92);
      expect(veilFill?.fillStyle).toBe("rgb(43, 39, 71)");

      ops2d.length = 0;
      renderCardSnapshotCanvas({
        width: 240,
        height: 300,
        radius: 8,
        cornerExponent: 2,
        cardCss: "rgb(220, 219, 216)",
        veilCss: "rgb(43, 39, 71)",
        img: null,
        veiled: false,
        placeholderUrl: "data:image/png;base64,AAA",
      });
      const placeholderDraw = ops2d.find((op) => op.kind === "drawImage");
      expect(placeholderDraw?.filter).toBe(expectedPlaceholderBlur);
    }
  });

  it("克隆角标按钮及其后代可聚焦元素均移出 Tab 顺序（tabIndex=-1），且离场层与 track 均为 inert", () => {
    const host = document.createElement("div");
    host.className = "wall-host";
    host.getBoundingClientRect = () => rectOf(0, 0, 1000, 800);

    const scroller = document.createElement("div");
    scroller.className = "wall";
    scroller.setAttribute("data-wall-scroller", "");
    scroller.getBoundingClientRect = () => rectOf(0, 0, 1000, 800);

    const layer = document.createElement("div");
    layer.className = "wall-exit-layer";
    host.append(scroller, layer);
    document.body.appendChild(host);

    const card = document.createElement("div");
    card.dataset.wallItem = "c1";
    card.getBoundingClientRect = () => rectOf(40, 60, 200, 180);
    scroller.appendChild(card);

    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "card-sources";
    badge.dataset.wallControl = "c1";
    badge.style.opacity = "1";
    badge.getBoundingClientRect = () => rectOf(190, 210, 44, 22);

    const innerLink = document.createElement("a");
    innerLink.href = "#source";
    innerLink.textContent = "2 处";
    const innerSpan = document.createElement("span");
    innerSpan.tabIndex = 0;
    // 封面小到放不下时收起的图标，影子里也不能冒出来。
    const hiddenIcon = document.createElement("i");
    hiddenIcon.className = "hidden-icon";
    hiddenIcon.style.display = "none";
    badge.append(innerLink, innerSpan, hiddenIcon);
    scroller.appendChild(badge);

    const scan = vi.spyOn(scroller, "querySelectorAll");
    const fx = createExitFx(layer, host);
    fx.play({ ids: [...Array.from({ length: 100 }, (_, i) => String(i)), "c1"], intent: "purge", scroller });

    expect(scan).toHaveBeenCalledTimes(1);
    expect(layer.inert).toBe(true);
    expect(layer.hasAttribute("inert")).toBe(true);

    const track = layer.querySelector<HTMLElement>(".wall-exit-track");
    expect(track).not.toBeNull();
    expect(track?.inert).toBe(true);
    expect(track?.hasAttribute("inert")).toBe(true);

    const clonedBadge = layer.querySelector<HTMLButtonElement>(".wall-exit-badge");
    expect(clonedBadge).not.toBeNull();
    expect(clonedBadge?.getAttribute("aria-hidden")).toBe("true");
    expect(clonedBadge?.tabIndex).toBe(-1);
    expect(clonedBadge?.getAttribute("tabindex")).toBe("-1");

    const clonedLink = clonedBadge?.querySelector<HTMLAnchorElement>("a");
    const clonedSpan = clonedBadge?.querySelector<HTMLSpanElement>("span");
    expect(clonedBadge?.querySelector<HTMLElement>(".hidden-icon")?.style.display).toBe("none");
    expect(clonedLink?.style.display).toBe("");
    expect(clonedLink?.tabIndex).toBe(-1);
    expect(clonedSpan?.tabIndex).toBe(-1);

    fx.dispose();
  });
});
