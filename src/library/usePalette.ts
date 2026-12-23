import { useEffect, useState } from "react";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { INSPECTOR_WIDTH } from "../shell/InspectorResizer";
import { thumbnailTier } from "../wall/thumbnailTier";
import { type PaletteColor, readPalette } from "./imagePalette";

/** 记住最近看过的这么多张图的主色，来回切换时不重读。 */
const REMEMBERED = 300;
const remembered = new Map<string, PaletteColor[]>();

function remember(address: string, colors: PaletteColor[]) {
  if (remembered.size >= REMEMBERED) remembered.delete(remembered.keys().next().value!);
  remembered.set(address, colors);
}

/**
 * 一张图的主色，从离屏的缩略图里读。还没读到时是 null；读不到缩略图、读不了像素时是空的，下次看这张图再试。
 * 结果按图存：换了图的这一帧就不会带出上一张的颜色，迟到的结果也只记在它自己名下。
 */
export function usePalette(libraryId: string, imageId: string): PaletteColor[] | null {
  const tier = thumbnailTier(INSPECTOR_WIDTH.initial * window.devicePixelRatio);
  const address = `${libraryId}/${imageId}/${tier}`;
  const [read, setRead] = useState<{ address: string; colors: PaletteColor[] } | null>(null);
  useEffect(() => {
    if (remembered.has(address)) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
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
    image.src = thumbnailUrl(address);
    return () => {
      image.onload = image.onerror = null;
    };
  }, [address]);
  return remembered.get(address) ?? (read?.address === address ? read.colors : null);
}
