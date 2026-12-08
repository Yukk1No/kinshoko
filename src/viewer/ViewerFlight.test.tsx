import { useRef, useState } from "react";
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
    ["按放大", () => fireEvent.click(screen.getByLabelText("放大"))],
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
    wall.appendChild(card);
    host.appendChild(wall);
    expect(findCardElement(host, weirdId)).toBe(card);
    expect(wallTiles(() => host)(weirdId)?.el).toBe(card);
  });
});
