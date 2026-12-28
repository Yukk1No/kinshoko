import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { UI_SCALE_LEVELS, UiScaleContext } from "../shell/uiScale";
import { workspacePage } from "../test/workspacePage";
import { Wall } from "./Wall";
import { fakeBackend } from "../test/backend";

// #173：界面缩放只放大文字、按钮、侧栏；同一图片大小下，卡片在屏幕上的宽度与每行张数不变。
// 界面缩放 s 时，同一块屏幕的 CSS 宽度是原来的 1/s，devicePixelRatio 是系统的 s 倍。
const SCREEN_WIDTH = 1500;
let cssWidth = SCREEN_WIDTH;
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => cssWidth });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    workspace_browse: () =>
      workspacePage(Array.from({ length: 40 }, (_, i) => ({ id: String(i), width: 100, height: 100 }))),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** 墙上第一张卡片缩略图地址里的档位（`L1/0/档位`）。 */
const shownTier = () =>
  Number(new URL(document.querySelector<HTMLImageElement>(".wall .card img")!.src).pathname.split("/").at(-1));

async function wallAt(scale: number) {
  cssWidth = SCREEN_WIDTH / scale;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: scale });
  render(
    <UiScaleContext value={scale}>
      <Wall
        workspaceScope={{ kind: "all" }}
        scope={{ kind: "all" }}
        reloadKey={0}
        selected={new Set()}
        onSelectionChange={() => {}}
        onOpenImage={() => {}}
        viewerOpen={false}
        density={240}
      />
    </UiScaleContext>,
  );
  await screen.findAllByRole("img");
  const cards = [...document.querySelectorAll<HTMLElement>(".wall .card")];
  const firstRow = cards.filter((card) => parseFloat(card.style.top) === parseFloat(cards[0].style.top));
  return { perRow: firstRow.length, screenWidth: parseFloat(cards[0].style.width) * scale };
}

it.each(UI_SCALE_LEVELS)("界面缩放 %i% 时相邻卡片的双圈不重叠", async (percent) => {
  await wallAt(percent / 100);
  const wall = document.querySelector<HTMLElement>(".wall")!;
  const [first, next] = wall.querySelectorAll<HTMLElement>(".card");
  const gap = parseFloat(next.style.left) - parseFloat(first.style.left) - parseFloat(first.style.width);
  expect(parseFloat(wall.style.getPropertyValue("--wall-card-gap"))).toBeCloseTo(gap);
});

it("界面缩放 100% 与 150% 时每行张数相同，卡片的屏幕宽度几乎不变", async () => {
  const normal = await wallAt(1);
  cleanup();
  const zoomed = await wallAt(1.5);

  expect(normal.perRow).toBe(6);
  expect(zoomed.perRow).toBe(normal.perRow);
  // 右侧给滚动区命中区留的 16 px 是 CSS 像素，跟着界面放大（150% 时多占 8 个屏幕像素），六张分摊下来每张窄不到 2 px。
  expect(Math.abs(zoomed.screenWidth - normal.screenWidth)).toBeLessThan(2);
});

it("界面缩放 150% 时缩略图按卡片的实际设备像素计算，与 100% 时一样清楚", async () => {
  await wallAt(1.5);
  // 240 的图片大小在屏幕上是 240 个系统像素宽；devicePixelRatio 1.5 下卡片 160 CSS 像素 = 240 设备像素，再取 1.5 倍余量，
  // 即 360 像素，取到 384 档。
  expect(shownTier()).toBe(384);
});

it("WebView 的设备像素比晚于界面缩放档位到达时，缩略图在它到达后按新值换档", async () => {
  cssWidth = SCREEN_WIDTH / 1.5;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  render(
    <UiScaleContext value={1.5}>
      <Wall
        workspaceScope={{ kind: "all" }}
        scope={{ kind: "all" }}
        reloadKey={0}
        selected={new Set()}
        onSelectionChange={() => {}}
        onOpenImage={() => {}}
        viewerOpen={false}
        density={240}
      />
    </UiScaleContext>,
  );
  await screen.findAllByRole("img");
  expect(shownTier()).toBe(256);

  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.5 });
  await act(async () => {
    window.dispatchEvent(new Event("resize"));
  });

  await waitFor(() => expect(shownTier()).toBe(384));
});
