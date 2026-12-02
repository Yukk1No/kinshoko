// 订阅墙的墙头（#949）：作品上方、作品列表（listbox）之外的一块。点墙头里的按钮不清空选择、不关托盘，
// 右键墙头不弹墙的菜单，作品按墙头的高度往下排。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PixivWork } from "../bindings/PixivWork";
import { resize } from "../test/platform";
import { forgetPageSizes } from "./pageSizes";
import { prepare, work } from "./PixivCollect.fixtures";
import { PixivWall, type WallSection } from "./PixivWall";

vi.mock("./imageSize", () => ({
  loadImageSize: () => Promise.resolve({ width: 800, height: 600 }),
}));

const pages = (id: string, count: number) =>
  Array.from({ length: count }, (_, p) => ({
    sourcePage: p,
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p${p}.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p${p}.jpg`,
    original: `https://i.pximg.net/img-original/${id}_p${p}.png`,
  }));

let headerHeight = 0;

const nativeOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;

beforeEach(() => {
  prepare();
  forgetPageSizes();
  headerHeight = 0;
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-wall-chrome") ? headerHeight : 0;
    },
  });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", nativeOffsetHeight);
});

const works: PixivWork[] = [work("1"), work("5", { pages: pages("5", 3) }), work("8"), work("9")];
const sections: WallSection[] = [
  { key: "new", works },
  { key: "more", works: [work("21"), work("22")] },
];
const header = <button type="button">画师名片</button>;

const option = (name: string) => screen.getByRole("option", { name });
const top = (name: string) => parseFloat(option(name).style.top);

describe("订阅墙的墙头", () => {
  it("墙头在作品列表之外；作品与后面一段都按墙头的高度往下排", () => {
    const baseline = render(<PixivWall sections={sections} safe={false} />);
    const before = [top("作品1，画师"), top("作品21，画师")];
    baseline.unmount();

    headerHeight = 140;
    render(<PixivWall sections={sections} safe={false} header={header} />);
    const list = screen.getByRole("listbox");
    const button = screen.getByRole("button", { name: "画师名片" });
    expect(list.classList.contains("pw-canvas")).toBe(true);
    expect(list.contains(button)).toBe(false);
    expect(button.closest("[role=listbox]")).toBeNull();
    expect([top("作品1，画师"), top("作品21，画师")]).toEqual(before.map((y) => y + 140));

    headerHeight = 60;
    act(() => resize(button.parentElement!));
    expect([top("作品1，画师"), top("作品21，画师")]).toEqual(before.map((y) => y + 60));
  });

  it("点墙头里的按钮不清空选择、不关托盘；右键墙头不弹墙的菜单", async () => {
    headerHeight = 80;
    render(<PixivWall sections={sections} safe={false} header={header} />);
    fireEvent.click(screen.getByRole("button", { name: "3 页" }));
    await screen.findByRole("option", { name: "作品5，第 1 页" });
    fireEvent.click(option("作品5，第 2 页"), { clientX: 400, clientY: 500 });
    expect(option("作品5，第 2 页").getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("[data-wall-tray]")).not.toBeNull();

    const button = screen.getByRole("button", { name: "画师名片" });
    // 墙头在作品上方：按在离那一页很远的地方，不算双击。
    fireEvent.pointerDown(button, { clientX: 40, clientY: 20 });
    fireEvent.click(button, { clientX: 40, clientY: 20 });
    expect(document.querySelector("[data-wall-tray]")).not.toBeNull();
    expect(option("作品5，第 2 页").getAttribute("aria-selected")).toBe("true");

    fireEvent.contextMenu(button);
    expect(screen.queryByRole("menu")).toBeNull();

    // 右键墙的空白处仍弹菜单。
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    fireEvent.contextMenu(document.querySelector(".pw-canvas")!);
    expect(await screen.findByRole("menu")).toBeTruthy();
  });
});
