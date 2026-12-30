// 按颜色找图：在真的图片页里点常用色、点尺子、换托盘、拖边界，看墙收到的条件、顶栏和张数是不是一致。
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend, doubleClick, library, page, sent, wallPage } from "./App.fixtures";
import type { ColorFilter } from "./bindings/ColorFilter";
import type { WorkspaceQuery } from "./bindings/WorkspaceQuery";
import {
  at,
  colorReplies,
  countOf,
  coverage,
  hoverPreset,
  openPanel,
  palettes,
  preset,
  rest,
  rgb,
  ruler,
  stubRulerLayout,
  tip,
} from "./colors/colors.fixtures";
import { TOLERANCES } from "./colors/reach";
import { pushStateChanged } from "./test/stateChanged";
import "./test/subscriptionsPage";

beforeEach(() => {
  localStorage.clear();
  mockConvertFileSrc("windows");
  stubRulerLayout();
  Object.assign(palettes, { ready: 200, pending: 0, version: 4 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 自动标签都打完了，右下角只剩颜色的进度。 */
const tagged = {
  state: "idle",
  model: "x",
  device: "cpu",
  gpu: null,
  tagged: 0,
  unknown: 0,
  failed: { unreadable: 0, crashed: 0 },
};
const browse = ({ query }: { query: WorkspaceQuery }) =>
  query.colors && {
    ...wallPage({ ...page, total: countOf(query.colors) }),
    palettes: coverage(query),
  };

async function start(overrides: Record<string, unknown> = {}) {
  backend(library, undefined, { ...colorReplies, tagging_status: tagged, workspace_browse: browse, ...overrides });
  render(<App />);
  await waitFor(() => expect(document.querySelectorAll("[data-wall-item]").length).toBe(2));
  await openPanel();
  await waitFor(() => expect(preset("sakura").getAttribute("aria-label")).toMatch(/有 \d+ 张/));
}
const queries = () =>
  sent("workspace_browse")
    .map((args) => args.query as WorkspaceQuery & { limit: number })
    .filter((query) => query.limit !== 6);
const asked = (): ColorFilter | undefined => queries().at(-1)!.colors;
/** 顶栏写着找到几张。 */
const found = async (colors: Omit<ColorFilter, "tolerance"> & Partial<ColorFilter>) => {
  const filter = { tolerance: "medium" as const, ...colors };
  await waitFor(() => expect(asked()).toEqual(filter));
  await waitFor(() => expect(document.querySelector(".result-count")?.textContent).toBe(`${countOf(filter)} 张`));
};
const say = (text: string) => Number(/(\d+) 张/.exec(text)![1]);
const left = (text: string) => Number(/剩 (\d+) 张/.exec(text)![1]);
const click = async (name: string) => {
  fireEvent.click(preset(name));
  await rest();
};
const topbar = () => document.querySelector<HTMLElement>(".topbar")!;
const chips = () => [...topbar().querySelectorAll(".color-chip")].map((chip) => chip.textContent);
const badge = () => topbar().querySelector<HTMLElement>(".color-badge");
const checked = () => document.querySelector('.tol-seg [data-checked], .tol-seg [aria-checked="true"]')?.textContent;

describe("常用色", () => {
  it("指着时预告几张，点下去就是几张；连着点两种默认都要有，再点一次去掉", async () => {
    await start();
    expect(say(await hoverPreset("dustyPink"))).toBe(
      countOf({ all: [rgb("dustyPink")], any: [], tolerance: "medium" }),
    );
    await click("dustyPink");
    await found({ all: [rgb("dustyPink")], any: [] });

    const both = [rgb("dustyPink"), rgb("sakura")];
    const text = await hoverPreset("sakura");
    expect(text).toContain("加上后");
    expect(left(text)).toBe(countOf({ all: both, any: [], tolerance: "medium" }));
    await click("sakura");
    await found({ all: both, any: [] });

    await click("dustyPink");
    await found({ all: [rgb("sakura")], any: [] });
    expect(preset("sakura").getAttribute("aria-pressed")).toBe("true");
    expect(preset("dustyPink").getAttribute("aria-pressed")).toBe("false");
  });

  it("满六种以后再点只提示，条件不变", async () => {
    await start();
    for (const name of ["sakura", "greyPurple", "warmYellow", "blue", "grass", "inkBlack"]) await click(name);
    await waitFor(() => expect(asked()!.all).toHaveLength(6));
    const before = queries().length;
    await click("vermilion");
    expect(await screen.findByText("最多同时找 6 种颜色")).toBeTruthy();
    expect(asked()!.all).toHaveLength(6);
    expect(queries()).toHaveLength(before);
  });
});

describe("尺子", () => {
  it.each([
    [90, 100, "hue"],
    [446, 50, "hue"],
    [30, 80, "grey"],
  ] as const)("指着 (%s, %s) 预告几张，点下去就是几张", async (x, y, side) => {
    await start();
    fireEvent.pointerMove(ruler(), at(x, y, side));
    await rest();
    const promised = say(tip());
    fireEvent.pointerDown(ruler(), at(x, y, side));
    fireEvent.pointerUp(ruler(), at(x, y, side));
    await waitFor(() => expect(asked()?.all).toHaveLength(1));
    expect(countOf(asked()!)).toBe(promised);
    await found(asked()!);
  });

  it("按住一块拖走是改这种颜色，不会多出一种；按一下只选中它来微调", async () => {
    await start();
    await click("warmYellow");
    await click("blue");
    const frame = document.querySelector<HTMLElement>('.frame[data-i="0"]')!;
    const before = queries().length;
    fireEvent.pointerDown(frame, at(130, 50));
    fireEvent.pointerUp(frame, at(130, 50));
    await rest();
    expect(document.querySelector('.frame[data-i="0"]')!.hasAttribute("data-on")).toBe(true);
    expect(queries()).toHaveLength(before);

    fireEvent.pointerDown(document.querySelector('.frame[data-i="0"]')!, at(130, 50));
    fireEvent.pointerMove(ruler(), at(300, 60));
    fireEvent.pointerUp(ruler(), at(300, 60));
    await waitFor(() => expect(asked()!.all[0]).not.toEqual(rgb("warmYellow")));
    expect(asked()!.all).toHaveLength(2);
    expect(asked()!.all[1]).toEqual(rgb("blue"));
  });

  it.each(["dustyPink", "sky", "inkBlack"])("%s：拖宽边界，三档按钮跟到同色系", async (name) => {
    await start();
    await click(name);
    const grip = document.querySelector(".frame .grip.is-r")!;
    const side = name === "inkBlack" ? "grey" : "hue";
    fireEvent.pointerDown(grip, at(200, 60, side));
    expect(tip()).toContain("差不多");
    fireEvent.pointerMove(ruler(), at(side === "grey" ? -500 : 1200, 60, side));
    expect(checked()).toBe("同色系");
    fireEvent.pointerUp(ruler(), at(1200, 60, side));
    await found({ all: [rgb(name)], any: [], tolerance: "broad" });
  });

  it("方向键微调，Delete 去掉这一种，不去碰墙上选着的图", async () => {
    await start();
    await click("warmYellow");
    const frame = screen.getByRole("slider", { name: /暖黄/ });
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    await waitFor(() => expect(asked()!.all[0]).not.toEqual(rgb("warmYellow")));
    fireEvent.keyDown(document.querySelector(".frame")!, { key: "Delete" });
    await waitFor(() => expect(asked()).toBeUndefined());
  });
});

describe("两只托盘与三档", () => {
  it("放进任选其一只动这一种；三档换了，墙和预告一起换", async () => {
    await start();
    await click("blue");
    await click("sky");
    await found({ all: [rgb("blue"), rgb("sky")], any: [] });
    fireEvent.click(screen.getByRole("button", { name: "天蓝改为任选其一" }));
    await found({ all: [rgb("blue")], any: [rgb("sky")] });
    fireEvent.click(screen.getByRole("radio", { name: "同色系" }));
    await found({ all: [rgb("blue")], any: [rgb("sky")], tolerance: "broad" });
    fireEvent.click(screen.getByRole("button", { name: "去掉蓝" }));
    await waitFor(() => expect(asked()!.all).toEqual([]));
    expect(asked()!.any).toEqual([rgb("sky")]);
  });
});

describe("顶栏让位", () => {
  it("选色区开着只有一枚角标，收起后写回完整条件；图片墙排在选色区后面", async () => {
    await start();
    for (const name of ["greyPurple", "sakura", "warmYellow"]) await click(name);
    fireEvent.click(screen.getByRole("button", { name: "暖黄改为任选其一" }));
    fireEvent.click(await screen.findByRole("button", { name: "微调樱粉" }));
    fireEvent.click(await screen.findByRole("button", { name: "樱粉改为任选其一" }));
    await waitFor(() => expect(asked()).toMatchObject({ all: [rgb("greyPurple")] }));
    expect(chips()).toEqual([]);
    expect(badge()!.textContent).toBe("3 种颜色");
    expect(badge()!.querySelector("svg")).toBeNull();

    const panel = screen.getByRole("region", { name: "按颜色找" });
    const wall = document.querySelector("[data-wall-item]")!;
    expect(panel.compareDocumentPosition(wall) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.contains(wall)).toBe(false);

    fireEvent.click(badge()!);
    expect(screen.queryByRole("region", { name: "按颜色找" })).toBeNull();
    expect(chips()).toEqual(["灰紫", "樱粉 或 暖黄"]);
    fireEvent.click(within(topbar()).getByRole("button", { name: "去掉樱粉 或 暖黄" }));
    await found({ all: [rgb("greyPurple")], any: [] });
  });

  it("Esc 收起选色区，条件留着；清空查找条件时颜色一起清掉", async () => {
    await start();
    await click("greyPurple");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "按颜色找" })).toBeNull());
    expect(chips()).toEqual(["灰紫"]);
    fireEvent.click(screen.getByRole("button", { name: "清除条件" }));
    await waitFor(() => expect(asked()).toBeUndefined());
    expect(chips()).toEqual([]);
  });
});

describe("从墙上的图取色", () => {
  it("点图是取色，不选图；Esc 先放下吸管，再收起选色区", async () => {
    await start();
    const image = document.querySelector<HTMLImageElement>("[data-wall-item] img")!;
    image.setAttribute("data-loaded", "");
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    for (const side of ["naturalWidth", "naturalHeight"]) Object.defineProperty(image, side, { value: 100 });
    // 图上到处是同一种粉。
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((_: string, options?: object) =>
      options
        ? {
            clearRect: () => {},
            drawImage: () => {},
            getImageData: () => ({
              data: new Uint8ClampedArray(Array.from({ length: 9 }, () => [236, 159, 169, 255]).flat()),
            }),
          }
        : null) as never);
    const dropper = () => screen.getByRole("button", { name: "从图上取色" });
    const point = { clientX: 40, clientY: 40, button: 0 };

    fireEvent.click(dropper());
    expect(dropper().getAttribute("aria-pressed")).toBe("true");
    fireEvent.pointerMove(image, point);
    await rest();
    expect(document.querySelector(".drop-live")?.textContent).toContain("#EC9FA9");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(dropper().getAttribute("aria-pressed")).toBe("false"));
    expect(asked()).toBeUndefined();

    fireEvent.click(dropper());
    fireEvent.click(image, point);
    await waitFor(() => expect(asked()?.all).toEqual([[236, 159, 169]]));
    expect(dropper().getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector('[data-wall-item][aria-selected="true"]')).toBeNull();

    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "按颜色找" })).toBeNull());
  });
});

describe("只是临时筛一筛", () => {
  it("颜色不进查找条件，也不写进任何智能文件夹；带着颜色时没有“存为”", async () => {
    await start();
    await click("greyPurple");
    await found({ all: [rgb("greyPurple")], any: [] });
    for (const args of sent("workspace_resolve")) expect(JSON.stringify(args)).not.toMatch(/color/i);
    expect(queries().at(-1)!.conditions).toEqual({ conditions: [] });
    expect(sent("create_smart_folder")).toEqual([]);
    expect(screen.queryByRole("button", { name: /存为/ })).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/"all":|tolerance/);
  });
});

describe("旧图的颜色还没算完", () => {
  const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-wall-item]")];
  const fillTo = async (next: Partial<typeof palettes>) => {
    Object.assign(palettes, next);
    await act(() => pushStateChanged(["palette-fill"]));
  };
  const batch = () => queries().at(-1)!.paletteVersion;
  /** 正按灰紫找着，用的是第 4 批，后台还剩 50 张。 */
  const searching = async () => {
    Object.assign(palettes, { ready: 150, pending: 50, version: 4 });
    await start();
    await click("greyPurple");
    await found({ all: [rgb("greyPurple")], any: [] });
    expect(await screen.findByText("剩 50 张")).toBeTruthy();
    await waitFor(() => expect(tiles()).toHaveLength(2));
  };
  const neverAsks = () => expect(screen.queryByRole("button", { name: /更新/ })).toBeNull();

  it("后台算着时墙和张数停在同一批；补完自己换成新的一批，墙不重挂，不用点任何按钮", async () => {
    await searching();
    // 又算完一些：墙不重查，之后问的仍是第 4 批。
    const before = queries().length;
    await fillTo({ ready: 180, pending: 20, version: 9 });
    await rest();
    expect(queries()).toHaveLength(before);
    expect(await screen.findByText("剩 20 张")).toBeTruthy();
    await click("sakura");
    await waitFor(() => expect(asked()!.all).toHaveLength(2));
    expect(batch()).toBe(4);
    await hoverPreset("blue");
    expect((sent("color_counts").at(-1)!.query as WorkspaceQuery).paletteVersion).toBe(4);
    neverAsks();

    const [first] = tiles();
    const settled = queries().length;
    await fillTo({ ready: 200, pending: 0, version: 9 });
    await waitFor(() => expect(batch()).toBe(9));
    neverAsks();
    // 原处重读：还是那面墙、那几张卡片，阅读位置不丢；一批只换一次。
    await rest();
    expect(tiles()[0]).toBe(first);
    expect(queries()).toHaveLength(settled + 1);
    // 之后的张数也都用新的第 9 批。
    await hoverPreset("grass");
    expect((sent("color_counts").at(-1)!.query as WorkspaceQuery).paletteVersion).toBe(9);
  });

  it("正选着几张时先不换，取消多选后马上换", async () => {
    await searching();
    fireEvent.click(tiles()[0]);
    fireEvent.click(tiles()[1], { ctrlKey: true });
    await waitFor(() => expect(document.querySelector(".selbar-float")).toBeTruthy());
    const before = queries().length;
    await fillTo({ ready: 200, pending: 0, version: 9 });
    await rest();
    await rest();
    expect(queries()).toHaveLength(before);
    expect(document.querySelectorAll('[data-wall-item][aria-selected="true"]')).toHaveLength(2);
    neverAsks();

    fireEvent.click(tiles()[1], { ctrlKey: true });
    await waitFor(() => expect(batch()).toBe(9));
    // 剩下选着的一张还选着。
    expect(document.querySelectorAll('[data-wall-item][aria-selected="true"]')).toHaveLength(1);
    neverAsks();
  });

  it("开着大图时先不换，也不关掉大图；回到图片墙后马上换", async () => {
    await searching();
    doubleClick(tiles()[0]);
    await waitFor(() => expect(document.querySelector(".viewer")).toBeTruthy());
    const before = queries().length;
    await fillTo({ ready: 200, pending: 0, version: 9 });
    await rest();
    await rest();
    expect(queries()).toHaveLength(before);
    expect(document.querySelector(".viewer")).toBeTruthy();
    neverAsks();

    // 图还在飞回卡片时墙先不动，落好了才换。
    document.documentElement.style.setProperty("--t-slow", "300ms");
    try {
      fireEvent.keyDown(document.querySelector(".viewer")!, { key: "Escape" });
      await waitFor(() => expect(document.querySelector(".viewer")).toBeNull());
      expect(queries()).toHaveLength(before);
      await waitFor(() => expect(batch()).toBe(9));
    } finally {
      document.documentElement.style.removeProperty("--t-slow");
    }
    neverAsks();
  });

  it("都算完了就没有进度", async () => {
    await start();
    await click("greyPurple");
    await rest();
    expect(document.querySelector(".k-tagging-pill")).toBeNull();
    expect(sent("palette_fill_start")).toEqual([]);
  });
});

describe("一张也没找到", () => {
  it("放宽到同色系，或清空颜色", async () => {
    await start({
      workspace_browse: ({ query }: { query: WorkspaceQuery }) =>
        query.colors && {
          ...wallPage(query.colors.tolerance === "broad" ? page : { cards: [], nextCursor: null, total: 0 }),
          palettes: coverage(query),
        },
    });
    await click("greyPurple");
    expect(await screen.findByText("没有这种颜色的图")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "放宽到同色系" }));
    await waitFor(() => expect(document.querySelectorAll("[data-wall-item]").length).toBe(2));
    expect(TOLERANCES.at(-1)).toBe(asked()!.tolerance);
  });
});
