import { useEffect, useState } from "react";
import { type PaletteColor, readPalette } from "./imagePalette";

/** 记住最近看过的这么多张图的主色，来回切换时不重读。 */
const REMEMBERED = 300;
const remembered = new Map<string, PaletteColor[]>();

/** 只通知正在等同一张图的预览。命中旧色卡不能证明现在还能读图，不发通知。 */
const loaded = new Set<(url: string) => void>();

export function onPaletteImageLoad(url: string, retry: () => void) {
  const listener = (src: string) => {
    if (src === url) retry();
  };
  loaded.add(listener);
  return () => {
    loaded.delete(listener);
  };
}

function remember(address: string, colors: PaletteColor[]) {
  if (remembered.size >= REMEMBERED) remembered.delete(remembered.keys().next().value!);
  remembered.set(address, colors);
}

/**
 * 一张图的主色，从离屏的缩略图里读。还没读到时是 null；读不到缩略图、读不了像素时是空的，下次看这张图再试。
 * `address` 是这张小图的地址，`urlOf` 把它换成能读的网址（图库的缩略图、订阅作品的预览图各一种，要是固定的函数）。
 * 结果按地址存：换了图的这一帧就不会带出上一张的颜色，迟到的结果也只记在它自己名下。
 */
export function usePalette(address: string, urlOf: (address: string) => string | null): PaletteColor[] | null {
  const [read, setRead] = useState<{ address: string; colors: PaletteColor[] } | null>(null);
  useEffect(() => {
    if (remembered.has(address)) return;
    const url = urlOf(address);
    if (!url) {
      setRead({ address, colors: [] });
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      for (const notify of loaded) notify(url);
      let colors: PaletteColor[] = [];
      try {
        colors = readPalette(image);
        remember(address, colors);
      } catch {
        // 忽略失败：画布读不了像素时没有色卡，其余内容照常。
      }
      setRead({ address, colors });
    };
    image.onerror = () => setRead({ address, colors: [] });
    image.src = url;
    return () => {
      image.onload = image.onerror = null;
    };
  }, [address, urlOf]);
  return remembered.get(address) ?? (read?.address === address ? read.colors : null);
}
