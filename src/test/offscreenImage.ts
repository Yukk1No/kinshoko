import { act } from "@testing-library/react";
import { vi } from "vitest";

type Offscreen = { src: string; onload: (() => void) | null; onerror: (() => void) | null };

/**
 * 代替 `new Image()` 与画布：jsdom 两样都不会真的读图。返回请求过的图，用例自己决定哪张读到、哪张读不到；
 * `pixels` 是画布读出来的像素（RGBA，十个一行），给函数时每次读都调用。用例结束后要 `vi.unstubAllGlobals()` 与 `vi.restoreAllMocks()`。
 */
export function stubOffscreenImages(pixels: Uint8ClampedArray | (() => Uint8ClampedArray)) {
  const asked: Offscreen[] = [];
  vi.stubGlobal(
    "Image",
    class implements Offscreen {
      src = "";
      crossOrigin = "";
      onload = null;
      onerror = null;
      constructor() {
        asked.push(this);
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: () => {},
    getImageData: () => {
      const data = typeof pixels === "function" ? pixels() : pixels;
      return { data, width: Math.min(10, data.length / 4) };
    },
  } as unknown as CanvasRenderingContext2D);
  return {
    asked,
    load: (index: number) => act(async () => asked[index].onload?.()),
    fail: (index: number) => act(async () => asked[index].onerror?.()),
  };
}

/** 按各占几个像素拼出一段 RGBA。 */
export function pixelsOf(...runs: [rgb: [number, number, number], count: number][]) {
  return new Uint8ClampedArray(
    runs.flatMap(([rgb, count]) => Array.from({ length: count }, () => [...rgb, 255]).flat()),
  );
}
