import { useLayoutEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { BrowserCard } from "../wall/wallShared";
import { Viewer } from "./Viewer";
import { ViewerLayer } from "./ViewerLayer";
import { wallTiles } from "./tileAnchor";
import { findCardElement } from "../wall/wallShared";
import { setMedia } from "../test/platform";
import { fakeBackend } from "../test/backend";
import type { ImageDetail } from "../bindings/ImageDetail";

const testImageDetail = (id = "img"): ImageDetail => ({
  id,
  originalName: `${id}.png`,
  width: 10,
  height: 10,
  folders: [],
  note: { manual: null, sources: [] },
  collectedAt: 0,
  sourceLinks: [],
  deletedAt: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  versions: { previous: null, newer: [] },
  taggingFailure: null,
});

const LANDED = { timeout: 4000 };
const makeCard = (id: string, adult = false) =>
  ({ id, libraryId: "L1", imageId: id, width: 1000, height: 800, adult, thumbnail: "" }) as unknown as BrowserCard;
const cards = {
  a: makeCard("a"),
  b: makeCard("b"),
  far: makeCard("far"),
  r18: makeCard("r18", true),
  veil: makeCard("veil", true),
  media: makeCard("media"),
};

/** 图片墙的替身：`a`、`b`、`r18`、`veil`、`media` 在视口里，`far` 滚出了视口，`gone` 不在墙上。 */
function Harness({
  initial = null,
  safe = false,
  instant = false,
  scope = 0,
}: {
  initial?: BrowserCard | null;
  safe?: boolean;
  instant?: boolean;
  /** 查看器层的 scopeKey：宿主撤销这次查看时变。 */
  scope?: number;
}) {
  const [viewing, setViewing] = useState<BrowserCard | null>(initial);
  const host = useRef<HTMLDivElement>(null);
  // Like the virtual wall, mount the distant selection in the layout pass after focus returns.
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => {
    if (!viewing && initial?.id === "distant") setMounted(true);
  }, [viewing, initial]);
  const item = (id: string, rect: string, extra: Record<string, string | boolean> = {}) => (
    <div className="card" data-id={id} data-wall-item={id} data-rect={rect} {...extra}>
      <img src={`thumb://${id}`} />
    </div>
  );
  return (
    <div className="wall-host" ref={host}>
      <div className="wall" data-testid="wall" data-wall-scroller="">
        {item("a", "10,20,100,80")}
        {item("b", "200,300,100,80")}
        {mounted && (
          <div tabIndex={-1} data-wall-item="distant" data-rect="380,240,120,96">
            <img src="thumb://distant" />
          </div>
        )}
        {item("far", "10,5000,100,80")}
        {item("r18", "10,120,100,80", { "data-leaving": safe })}
        {item("veil", "10,220,100,80", { "data-veiled": "true" })}
        <div className="k-media-card" data-wall-item="media" data-rect="300,20,100,80">
          <span className="k-media-card-content">
            <img src="thumb://media" />
          </span>
        </div>
      </div>
      {Object.values(cards).map((card) => (
        <button key={card.id} onClick={() => setViewing(card)}>{`open-${card.id}`}</button>
      ))}
      <button onClick={() => setViewing(makeCard("gone"))}>open-gone</button>
      <button onClick={() => setViewing(null)}>revoke</button>
      <ViewerLayer
        opened={viewing}
        locate={wallTiles(() => host.current)}
        isSealed={(card) => card.adult && safe}
        instant={instant}
        scopeKey={scope}
      >
        {(card) => <Viewer libraryId="L1" card={card} onClose={() => setViewing(null)} />}
      </ViewerLayer>
    </div>
  );
}

const flier = () => document.querySelector<HTMLElement>(".viewer-flier");
const viewer = () => document.querySelector<HTMLElement>(".viewer");
const original = () => screen.getByAltText("正在查看的参考图") as HTMLImageElement;
/** `close` 是画师按查看器顶栏的返回；其余是替身上的按钮。 */
const press = (name: string) =>
  name === "close"
    ? viewer() && fireEvent.click(viewer()!.querySelector(".viewer-back")!)
    : fireEvent.click(screen.getByText(name));
/** 让查看器的位图读完。 */
const loadOriginal = async () => {
  await act(async () => {
    fireEvent.load(original());
    await Promise.resolve();
  });
};

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(80);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rect = this.dataset.rect?.split(",").map(Number);
    return rect ? new DOMRect(rect[0], rect[1], rect[2], rect[3]) : new DOMRect(0, 0, 1000, 800);
  });
  mockConvertFileSrc("windows");
  fakeBackend.typed({ image: (args) => testImageDetail(args.imageId) });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("--t");
  document.documentElement.style.removeProperty("--t-fast");
});

describe("打开", () => {
  it("drops the opening thumbnail and tile marker on a scope change even when the id survives", () => {
    const { rerender } = render(<Harness />);
    press("open-a");
    expect(flier()).toBeTruthy();
    rerender(<Harness scope={1} />);
    expect(flier()).toBeNull();
    expect(document.querySelector("[data-flying]")).toBeNull();
    expect(viewer()?.dataset.flight).toBeUndefined();
  });

  it("慢解码时 H 立即镜像同一张飞行图，回程只做一次方向过渡", () => {
    render(<Harness />);
    press("open-a");
    const bitmap = flier()!.querySelector("img")!;
    for (const flipped of [true, false, true]) {
      fireEvent.keyDown(viewer()!, { key: "h" });
      expect(flier()!.querySelector("img")).toBe(bitmap);
      expect(bitmap.style.transform).toBe(flipped ? "scaleX(-1)" : "");
      expect(flier()!.hasAttribute("data-oriented")).toBe(false);
    }
    press("close");
    expect(Array.from(flier()!.querySelectorAll("img"), (img) => img.style.transform)).toEqual(["scaleX(-1)", ""]);
  });

  it.each(["dark", "light", "mid", "checker"])("透明图进出沿用舞台当前底材 %s", (background) => {
    localStorage.setItem("kinshoko.viewer.background", background);
    try {
      render(<Harness />);
      press("open-a");
      expect(flier()!.dataset.background).toBe(background);
      press("close");
      expect(flier()!.dataset.background).toBe(background);
    } finally {
      localStorage.removeItem("kinshoko.viewer.background");
    }
  });

  it("缩略图从卡片飞到查看区，到位并读完原图后才换下；顶栏与 Dock 等到位后进入", async () => {
    render(<Harness />);
    press("open-a");
    expect(viewer()!.dataset.flight).toBe("fly-in");
    expect(flier()!.querySelector("img")!.getAttribute("src")).toBe("thumb://a");
    expect(flier()!.style.left).toBe("10px");
    expect(flier()!.style.top).toBe("20px");
    expect(document.querySelector<HTMLElement>('.card[data-id="a"]')!.dataset.flying).toBe("");
    expect(original().style.visibility).toBe("hidden");

    await waitFor(() => expect(viewer()!.dataset.flight).toBeUndefined(), LANDED);
    // 到位了，原图还没读完：缩略图留着顶住，不出现空白或“正在读取”。
    expect(flier()).not.toBeNull();
    expect(original().style.visibility).toBe("hidden");
    expect(screen.queryByText("正在读取参考图…")).toBeNull();

    await loadOriginal();
    await waitFor(() => expect(flier()).toBeNull(), LANDED);
    expect(original().style.visibility).toBe("visible");
    expect(document.querySelector<HTMLElement>('.card[data-id="a"]')!.dataset.flying).toBeUndefined();
  });

  it("原图读取失败时不再遮着错误提示", async () => {
    render(<Harness />);
    press("open-a");
    await waitFor(() => expect(viewer()!.dataset.flight).toBeUndefined(), LANDED);
    fireEvent.error(original());
    await waitFor(() => expect(flier()).toBeNull(), LANDED);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it.each([
    [
      "滚轮缩放",
      () => fireEvent.wheel(document.querySelector(".viewer-stage")!, { deltaY: -200, clientX: 500, clientY: 400 }),
    ],
    ["按放大", () => fireEvent.keyDown(viewer()!, { key: "=" })],
    [
      "拖动平移",
      () => {
        const stage = document.querySelector(".viewer-stage")!;
        fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 500, clientY: 400 });
        fireEvent.pointerMove(stage, { pointerId: 1, clientX: 540, clientY: 420 });
        fireEvent.pointerUp(stage, { pointerId: 1 });
      },
    ],
  ])("飞行中%s：飞行当场结束，不追着新位置飞出查看区", async (_, gesture) => {
    render(<Harness />);
    press("open-a");
    expect(flier()).not.toBeNull();
    act(gesture);
    expect(flier()).toBeNull();
    expect(viewer()!.dataset.flight).toBeUndefined();
    expect(document.querySelector<HTMLElement>('.card[data-id="a"]')!.dataset.flying).toBeUndefined();
    await loadOriginal();
    expect(original().style.visibility).toBe("visible");
  });

  it("MediaCardFrame 的格子：从内容层的缩略图起飞（订阅墙这类卡片）", () => {
    render(<Harness />);
    press("open-media");
    expect(flier()!.querySelector("img")!.getAttribute("src")).toBe("thumb://media");
    expect(flier()!.style.left).toBe("300px");
    expect(document.querySelector<HTMLElement>('[data-wall-item="media"]')!.dataset.flying).toBe("");
  });

  it("飞行时墙外的界面退到背景，落定后回来", async () => {
    render(<Harness />);
    press("open-a");
    expect(document.querySelector(".viewer-flight[data-dim]")).not.toBeNull();
    await waitFor(() => expect(viewer()!.dataset.flight).toBeUndefined(), LANDED);
    expect(document.querySelector(".viewer-flight[data-dim]")).toBeNull();
  });

  it("飞行中换图：直接到位", () => {
    render(<Harness />);
    press("open-a");
    press("open-b");
    expect(flier()).toBeNull();
    expect(viewer()!.dataset.flight).toBeUndefined();
    expect(document.querySelector<HTMLElement>('.card[data-id="a"]')!.dataset.flying).toBeUndefined();
  });
});

describe("返回", () => {
  const openSettled = async (name: string) => {
    press(name);
    await waitFor(() => expect(viewer()!.dataset.flight).toBeUndefined(), LANDED);
    await loadOriginal();
    await waitFor(() => expect(flier()).toBeNull(), LANDED);
  };

  it.each(["stack-cover", "k-media-card-content"])("飞回 %s 封面，不落到外层纸边", (face) => {
    render(<Harness initial={cards.a} />);
    const tile = document.querySelector<HTMLElement>('[data-wall-item="a"]')!;
    tile.classList.add("is-stack");
    const cover = document.createElement("div");
    cover.className = face;
    cover.dataset.rect = "15,24,90,72";
    cover.append(tile.querySelector("img")!);
    tile.append(cover);
    press("close");
    expect(flier()?.style.left).toBe("15px");
    expect(flier()?.style.width).toBe("90px");
    expect(tile.dataset.flying).toBe("");
  });

  it.each(["transform", "translate", "width", "unloaded"])("落点不稳时原地淡出：%s", (reason) => {
    document.documentElement.style.setProperty("--t", "200ms");
    render(<Harness initial={cards.a} />);
    const tile = document.querySelector<HTMLElement>('[data-wall-item="a"]')!;
    const thumb = tile.querySelector("img")!;
    if (reason === "unloaded") {
      Object.defineProperties(thumb, { naturalWidth: { value: 0 }, naturalHeight: { value: 0 } });
    } else {
      tile.animate([{ [reason]: reason === "transform" ? "translateY(40px)" : "40px" }, {}], 260);
    }
    press("close");
    expect(viewer()!.dataset.flight).toBe("fade-out");
    expect(flier()).toBeNull();
    expect(tile.dataset.flying).toBeUndefined();
  });

  it("托盘移动结束后即使透明度还在变也能飞回", () => {
    render(<Harness initial={cards.a} />);
    const tile = document.querySelector<HTMLElement>('[data-wall-item="a"]')!;
    tile.animate([{ transform: "translateY(40px)" }, { transform: "none" }], 260).finish();
    tile.animate([{ opacity: 0 }, { opacity: 1 }], 260);
    press("close");
    expect(flier()?.style.left).toBe("10px");
    expect(tile.dataset.flying).toBe("");
  });

  it("长画幅按格内等比显示的实际位置落地", () => {
    render(<Harness initial={cards.a} />);
    const thumb = document.querySelector<HTMLImageElement>('[data-wall-item="a"] img')!;
    Object.defineProperties(thumb, { naturalWidth: { value: 100 }, naturalHeight: { value: 400 } });
    press("close");
    expect(flier()?.style.left).toBe("50px");
    expect(flier()?.style.width).toBe("20px");
    expect(flier()?.style.height).toBe("80px");
  });

  it("reads each return box once and skips unrelated scrolls", () => {
    render(<Harness initial={cards.a} />);
    const wall = screen.getByTestId("wall");
    const tile = wall.querySelector<HTMLElement>('[data-wall-item="a"]')!;
    const layer = document.querySelector<HTMLElement>(".viewer-flight")!;
    const spy = vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockClear();
    const reads = () => [wall, tile, layer].map((el) => spy.mock.contexts.filter((node) => node === el).length);
    press("close");
    fireEvent.scroll(viewer()!);
    expect(reads()).toEqual([1, 1, 1]);
    fireEvent.scroll(wall);
    expect(reads()).toEqual([2, 2, 2]);
  });

  it("飞回途中目标变为遮蔽，立即移除原图", async () => {
    render(<Harness initial={cards.a} />);
    await loadOriginal();
    press("close");
    const tile = document.querySelector<HTMLElement>('[data-wall-item="a"]')!;
    await act(async () => {
      tile.dataset.veiled = "true";
    });
    expect(flier()).toBeNull();
    expect(tile.dataset.flying).toBeUndefined();
  });

  it("虚拟墙在返回时才挂上当前图，绘制前补量并接回焦点", () => {
    render(<Harness initial={makeCard("distant")} />);
    press("close");
    expect(flier()?.style.left).toBe("380px");
    expect(flier()?.style.top).toBe("240px");
    expect(document.activeElement?.getAttribute("data-wall-item")).toBe("distant");
  });

  it("舞台平移但尺寸不变时，按返回那一刻的窗口坐标起飞", async () => {
    render(<Harness initial={cards.a} />);
    await loadOriginal();
    viewer()!.querySelector<HTMLElement>(".viewer-stage")!.dataset.rect = "80,60,1000,800";
    press("close");
    expect(flier()!.style.transform).toContain("translateX(70px) translateY(40px)");
  });

  it("放大平移后从舞台上的翻转与黑白画面起飞，幕布立即退场", async () => {
    render(<Harness initial={cards.a} />);
    await loadOriginal();
    fireEvent.keyDown(viewer()!, { key: "=" });
    const stage = document.querySelector(".viewer-stage")!;
    fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 500, clientY: 400 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 540, clientY: 420 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    fireEvent.keyDown(viewer()!, { key: "h" });
    fireEvent.keyDown(viewer()!, { key: "g" });
    expect(original().style.transform).toBe("translate(-85px, -80px) scaleX(-1)");
    press("close");
    expect(flier()!.style.transform).toContain("translateX(-95px) translateY(-100px) scaleX(12.5) scaleY(12.5)");
    expect(flier()!.querySelector("img")!.style.transform).toBe("scaleX(-1)");
    expect(flier()!.dataset.grayscale).toBe("true");
    expect(document.querySelector(".viewer-flight[data-dim]")).toBeNull();
  });

  it("接住舞台位图绕中心的旋转和纵向翻转，不重复套用平移", async () => {
    render(<Harness initial={cards.a} />);
    await loadOriginal();
    original().style.transform += " rotate(90deg) scaleY(-1)";
    press("close");
    expect(flier()!.querySelector("img")!.style.transform).toBe("rotate(90deg) scaleY(-1)");
  });

  it("只看画没有落点时，原画幅保持全窗直到淡完", async () => {
    document.documentElement.style.setProperty("--t", "200ms");
    render(<Harness initial={makeCard("gone")} />);
    await loadOriginal();
    fireEvent.keyDown(viewer()!, { key: "f" });
    const before = original().style.transform;
    press("close");
    expect(viewer()!.dataset.flight).toBe("fade-out");
    expect(viewer()!.dataset.focus).toBe("true");
    expect(original().style.transform).toBe(before);
    expect(original().style.visibility).toBe("visible");
    expect(viewer()!.querySelector(".viewer-bar")!.hasAttribute("inert")).toBe(true);
    expect(flier()).toBeNull();
    await waitFor(() => expect(viewer()).toBeNull());
  });

  it("只看画入场中途折返，从眼前的缩略图起飞，切换安全模式立即撤销", () => {
    const { rerender } = render(<Harness />);
    press("open-r18");
    fireEvent.keyDown(viewer()!, { key: "f" });
    flier()!.dataset.rect = "75,85,500,400";
    press("close");
    expect(flier()!.closest(".wall-host")).toBeNull();
    expect(flier()!.style.transform).toContain("translateX(65px) translateY(-35px) scaleX(5) scaleY(5)");
    rerender(<Harness safe />);
    expect(document.querySelector(".viewer-flight[data-window]")).toBeNull();
    expect(document.querySelector("[data-flying]")).toBeNull();
  });

  it("只看画飞向遮蔽格，窗口层仍只拿缩略图", async () => {
    render(<Harness initial={cards.veil} />);
    await loadOriginal();
    fireEvent.keyDown(viewer()!, { key: "f" });
    fireEvent.keyDown(viewer()!, { key: "h" });
    press("close");
    expect(flier()!.closest(".wall-host")).toBeNull();
    expect(flier()!.dataset.veiled).toBe("true");
    expect(Array.from(flier()!.querySelectorAll("img"), (img) => img.getAttribute("src"))).toEqual(["thumb://veil"]);
  });

  it("全窗放大后返回，飞行层脱离墙区裁切，按视口落点定位并随撤销立即卸载", async () => {
    const { rerender } = render(<Harness initial={cards.a} />);
    await loadOriginal();
    document.querySelector<HTMLElement>(".viewer-flight")!.dataset.rect = "220,68,780,732";
    fireEvent.keyDown(viewer()!, { key: "f" });
    fireEvent.keyDown(viewer()!, { key: "=" });
    press("close");
    expect(flier()!.closest(".wall-host")).toBeNull();
    expect(flier()!.parentElement!.parentElement).toBe(document.body);
    expect(flier()!.style.left).toBe("10px");
    expect(flier()!.style.top).toBe("20px");
    expect(flier()!.style.transform).toContain("translateX(-135px) translateY(-120px)");
    rerender(<Harness initial={cards.a} instant />);
    expect(flier()).toBeNull();
    expect(document.querySelector("[data-flying]")).toBeNull();
  });

  it("只看画直接返回时先恢复墙的尺寸，不再露出查看器顶行", () => {
    render(<Harness initial={cards.a} />);
    fireEvent.keyDown(viewer()!, { key: "f" });
    expect(viewer()!.hasAttribute("data-focus")).toBe(true);
    press("close");
    expect(viewer()!.dataset.flight).toBe("land");
    expect(viewer()!.hasAttribute("data-focus")).toBe(false);
    expect(viewer()!.querySelector(".viewer-bar")!.hasAttribute("inert")).toBe(true);
  });

  it("飞回途中窗口变化使目标离开视口，立即交还卡片并淡出", () => {
    render(<Harness initial={cards.a} />);
    press("close");
    const tile = document.querySelector<HTMLElement>('[data-wall-item="a"]')!;
    tile.dataset.rect = "100,1200,100,80";
    fireEvent.resize(window);
    expect(tile.dataset.flying).toBeUndefined();
    expect(flier()?.dataset.fading).toBe("true");
  });

  it("飞回途中重开另一张，旧图与卡片标记一起收掉", () => {
    render(<Harness initial={cards.a} />);
    press("close");
    const old = flier()!;
    press("open-b");
    expect(old.isConnected).toBe(false);
    expect(document.querySelectorAll(".viewer-flier")).toHaveLength(1);
    expect(document.querySelectorAll("[data-flying]")).toHaveLength(1);
    expect(document.querySelector<HTMLElement>("[data-flying]")?.dataset.wallItem).toBe("b");
  });

  it("缩回正在看的那张的卡片，顶栏与 Dock 先退出，落地后查看器才卸下", async () => {
    render(<Harness />);
    await openSettled("open-a");
    press("close");
    expect(viewer()!.dataset.flight).toBe("land");
    expect(viewer()!.hasAttribute("inert")).toBe(true);
    expect(flier()!.style.left).toBe("10px");
    expect(flier()!.style.top).toBe("20px");
    expect(original().style.visibility).toBe("hidden");
    // 从查看器已读完的位图起飞，不先跳回模糊的缩略图。
    expect(flier()!.querySelector("img")!.getAttribute("src")).toBe(original().getAttribute("src"));
    await waitFor(() => expect(viewer()).toBeNull(), LANDED);
    expect(flier()).toBeNull();
    expect(document.querySelector<HTMLElement>('.card[data-id="a"]')!.dataset.flying).toBeUndefined();
  });

  it("飞回途中图片墙滚动：跟着卡片的新位置落地", async () => {
    render(<Harness />);
    await openSettled("open-a");
    press("close");
    const flying = flier()!;
    const transforms: string[] = [];
    const watch = new MutationObserver(() => transforms.push(flying.style.transform));
    watch.observe(flying, { attributes: true, attributeFilter: ["style"] });
    const card = document.querySelector<HTMLElement>('.card[data-id="a"]')!;
    card.dataset.rect = "10,-40,100,80";
    fireEvent.scroll(screen.getByTestId("wall"));
    expect(flier()).toBe(flying);
    await waitFor(() => expect(viewer()).toBeNull(), LANDED);
    watch.disconnect();
    // 卡片从 (10, 20) 被滚到 (10, -40)：落点跟着上移 60 px。
    expect(transforms.at(-1)).toMatch(/translateY\(-60px\)/);
    expect(card.dataset.flying).toBeUndefined();
  });

  it("飞回途中卡片被滚出视口：改为淡出，卡片当场回来", async () => {
    render(<Harness />);
    await openSettled("open-a");
    press("close");
    const card = document.querySelector<HTMLElement>('.card[data-id="a"]')!;
    card.dataset.rect = "10,5000,100,80";
    fireEvent.scroll(screen.getByTestId("wall"));
    expect(flier()!.dataset.fading).toBe("true");
    expect(card.dataset.flying).toBeUndefined();
    await waitFor(() => expect(viewer()).toBeNull(), LANDED);
    expect(flier()).toBeNull();
  });

  it("飞回快落地时卡片被滚出视口：淡完才收掉，不被落地打断", async () => {
    render(<Harness />);
    await openSettled("open-a");
    press("close");
    document.documentElement.style.setProperty("--t-fast", "1500ms");
    const card = document.querySelector<HTMLElement>('.card[data-id="a"]')!;
    card.dataset.rect = "10,5000,100,80";
    fireEvent.scroll(screen.getByTestId("wall"));
    // 弹簧这时早已落定，淡出还没走完。
    await act(() => new Promise((resolve) => setTimeout(resolve, 800)));
    expect(flier()!.dataset.fading).toBe("true");
  });

  it("查看中换过图：缩回换后的那张", async () => {
    render(<Harness />);
    await openSettled("open-a");
    press("open-b");
    press("close");
    expect(flier()!.style.left).toBe("200px");
    expect(flier()!.style.top).toBe("300px");
    expect(document.querySelector<HTMLElement>('.card[data-id="b"]')!.dataset.flying).toBe("");
    expect(document.querySelector<HTMLElement>('.card[data-id="a"]')!.dataset.flying).toBeUndefined();
  });

  it("飞到一半按返回：同一个飞行元素掉头", () => {
    render(<Harness />);
    press("open-a");
    const flying = flier();
    press("close");
    expect(flier()).toBe(flying);
    expect(viewer()!.dataset.flight).toBe("land");
  });

  it("捕获等要求立刻看到图片墙时不播过渡", async () => {
    const { rerender } = render(<Harness />);
    await openSettled("open-a");
    rerender(<Harness instant />);
    press("close");
    expect(viewer()).toBeNull();
    expect(flier()).toBeNull();
  });
});

describe("墙外的图退回淡入淡出", () => {
  for (const name of ["far", "gone"]) {
    it(`${name}：没有飞行元素，打开淡入、返回淡出`, async () => {
      document.documentElement.style.setProperty("--t", "20ms");
      render(<Harness />);
      press(`open-${name}`);
      expect(flier()).toBeNull();
      expect(viewer()!.dataset.flight).toBe("fade-in");
      expect(original().style.visibility).toBe("hidden");
      await loadOriginal();
      // 淡入不挡原图。
      expect(original().style.visibility).toBe("visible");
      press("close");
      expect(flier()).toBeNull();
      expect(viewer()!.dataset.flight).toBe("fade-out");
      await waitFor(() => expect(viewer()).toBeNull());
    });
  }
});

describe("减弱动效", () => {
  it("开合都直接切换：没有飞行元素，也没有过渡阶段", async () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    document.documentElement.style.setProperty("--t", "20ms");
    render(<Harness />);
    press("open-a");
    expect(flier()).toBeNull();
    expect(viewer()!.dataset.flight).toBeUndefined();
    await loadOriginal();
    expect(original().style.visibility).toBe("visible");
    press("close");
    expect(viewer()).toBeNull();
  });
});

describe("过渡中途不再要动画", () => {
  it("打开途中开启减弱动效：飞行元素收掉，原图可以直接显示", async () => {
    render(<Harness />);
    press("open-a");
    expect(flier()).not.toBeNull();
    act(() => setMedia("(prefers-reduced-motion: reduce)", true));
    await waitFor(() => expect(flier()).toBeNull(), LANDED);
    expect(viewer()!.dataset.flight).toBeUndefined();
    await loadOriginal();
    expect(original().style.visibility).toBe("visible");
  });

  it("飞回途中开启减弱动效：查看器当场卸下", async () => {
    render(<Harness initial={cards.a} />);
    press("close");
    expect(flier()).not.toBeNull();
    act(() => setMedia("(prefers-reduced-motion: reduce)", true));
    await waitFor(() => expect(viewer()).toBeNull());
    expect(flier()).toBeNull();
  });

  it("飞回途中来了捕获请求：查看器当场卸下", () => {
    const { rerender } = render(<Harness initial={cards.a} />);
    press("close");
    expect(flier()).not.toBeNull();
    rerender(<Harness initial={cards.a} instant />);
    expect(viewer()).toBeNull();
    expect(flier()).toBeNull();
  });
});

describe("撤销图片的关闭", () => {
  it("修订前进、图已不在这类关闭不飞也不淡：原图不再留在屏幕上", async () => {
    document.documentElement.style.setProperty("--t", "20ms");
    render(<Harness initial={cards.a} />);
    await loadOriginal();
    press("revoke");
    expect(viewer()).toBeNull();
    expect(flier()).toBeNull();
  });

  it("飞回途中宿主撤销了这次查看（换了浏览范围）：当场收掉", async () => {
    const { rerender } = render(<Harness initial={cards.a} />);
    await loadOriginal();
    press("close");
    expect(flier()).not.toBeNull();
    rerender(<Harness initial={cards.a} scope={1} />);
    expect(viewer()).toBeNull();
    expect(flier()).toBeNull();
  });

  it("打开途中图片被撤销：当场收掉", () => {
    render(<Harness />);
    press("open-a");
    press("revoke");
    expect(viewer()).toBeNull();
    expect(flier()).toBeNull();
  });
});

describe("安全模式", () => {
  it("遮蔽的卡片打开时，飞行全程带遮蔽，只拿缩略图，原图一直隐藏", async () => {
    render(<Harness />);
    press("open-veil");
    expect(flier()!.dataset.veiled).toBe("true");
    expect(flier()!.querySelector("img")!.getAttribute("src")).toBe("thumb://veil");
    expect(original().style.visibility).toBe("hidden");
    // 原图此时已读完，也不能换上来。
    await loadOriginal();
    expect(flier()!.dataset.veiled).toBe("true");
    expect(flier()!.querySelector("img")!.getAttribute("src")).toBe("thumb://veil");
    expect(original().style.visibility).toBe("hidden");
    for (const img of flier()!.querySelectorAll("img")) expect(img.getAttribute("src")).toBe("thumb://veil");
  });

  it("飞向遮蔽的卡片时，即使查看器已读完原图，也只拿缩略图", async () => {
    render(<Harness initial={cards.veil} />);
    const thumb = document.querySelector<HTMLImageElement>('[data-wall-item="veil"] img')!;
    Object.defineProperties(thumb, { naturalWidth: { value: 0 }, naturalHeight: { value: 0 } });
    await loadOriginal();
    expect(original().style.visibility).toBe("visible");
    press("close");
    expect(flier()!.dataset.veiled).toBe("true");
    expect(flier()!.querySelector("img")!.getAttribute("src")).toBe("thumb://veil");
    expect(original().style.visibility).toBe("hidden");
  });

  it("打开途中开启安全模式：立刻带上遮蔽，到位后也不换原图", async () => {
    const { rerender } = render(<Harness />);
    press("open-r18");
    expect(flier()!.dataset.veiled).toBe("false");
    rerender(<Harness safe />);
    expect(flier()!.dataset.veiled).toBe("true");
    await loadOriginal();
    await waitFor(() => expect(viewer()!.dataset.flight).toBeUndefined(), LANDED);
    expect(flier()!.dataset.veiled).toBe("true");
    expect(original().style.visibility).toBe("hidden");
  });

  it("安全模式关掉查看器时不飞也不淡，这一帧就消失", async () => {
    document.documentElement.style.setProperty("--t", "20ms");
    const { rerender } = render(<Harness initial={cards.r18} />);
    await loadOriginal();
    rerender(<Harness initial={cards.r18} safe />);
    // 查看器还没收到关闭时，原图也已经藏起来。
    expect(original().style.visibility).toBe("hidden");
    press("close"); // 即使这一刻按的是返回。
    expect(viewer()).toBeNull();
    expect(flier()).toBeNull();
  });

  it("飞回途中开启安全模式：立刻收掉，不把原图带着飞完", async () => {
    const { rerender } = render(<Harness initial={cards.r18} />);
    await loadOriginal();
    press("close");
    expect(flier()).not.toBeNull();
    rerender(<Harness initial={cards.r18} safe />);
    expect(flier()).toBeNull();
    expect(viewer()).toBeNull();
  });

  it("墙外的成人图淡出途中开启安全模式：同样立刻收掉", () => {
    document.documentElement.style.setProperty("--t", "2000ms");
    const { rerender } = render(<Harness initial={makeCard("gone", true)} />);
    press("close");
    expect(viewer()!.dataset.flight).toBe("fade-out");
    rerender(<Harness safe />);
    expect(viewer()).toBeNull();
  });

  it("findCardElement 与格子位置对含引号、反斜杠与方括号的 id 正常查找且不抛 SyntaxError（#716）", () => {
    const host = document.createElement("div");
    const wall = document.createElement("div");
    wall.className = "wall";
    wall.dataset.wallScroller = "";
    const card = document.createElement("div");
    card.className = "card";
    const weirdId = 'a"b\\c[1]';
    card.dataset.id = weirdId;
    card.dataset.wallItem = weirdId;
    card.append(document.createElement("img"));
    wall.appendChild(card);
    host.appendChild(wall);
    expect(findCardElement(host, weirdId)).toBe(card);
    expect(wallTiles(() => host)(weirdId)?.el).toBe(card);
  });
});

describe("wallTiles", () => {
  it("reuses mounted cards across returns and rechecks their geometry and identity", () => {
    const wall = document.createElement("div");
    wall.dataset.wallScroller = "";
    wall.innerHTML = Array.from({ length: 1000 }, (_, id) => `<div data-wall-item="${id}"><img></div>`).join("");
    const last = wall.lastElementChild as HTMLElement;
    const scan = vi.spyOn(wall, "querySelectorAll");
    const locate = wallTiles(() => wall);
    for (const span of [1, 120]) {
      for (let i = 0; i < 120; i++) {
        const id = String(999 - (i % span));
        expect(locate(id)?.el.dataset.wallItem).toBe(id);
      }
    }
    expect(scan.mock.calls.length).toBe(1);
    last.dataset.rect = "30,40,100,80";
    expect(locate("999")?.rect.x).toBe(30);
    last.dataset.veiled = "true";
    expect(locate("999")?.veiled).toBe(true);
    last.dataset.leaving = "true";
    expect(locate("999")).toBeNull();
    delete last.dataset.leaving;
    last.dataset.wallItem = "new";
    expect(locate("999")).toBeNull();
    const replacement = last.cloneNode(true) as HTMLElement;
    replacement.dataset.wallItem = "999";
    wall.append(replacement);
    expect(locate("999")?.el).toBe(replacement);
    const otherWall = wall.cloneNode(false) as HTMLElement;
    otherWall.append(replacement);
    expect(locate("999")).toBeNull();
  });
});
