import { createContext } from "react";
import type { ColorSearch } from "./colorSearch";
import type { ColorSource } from "./useColorCounts";

/** 工作区给详情色卡的找同色：点一下按这种颜色找，再点一下取消。订阅作品没有它，不出现这一行。 */
export type ColorFind = {
  search: ColorSearch;
  toggle: (hex: string) => void;
  source: ColorSource;
  /** 现在看的不是整个图库：在某个文件夹里，或已经有条件。 */
  narrowed: boolean;
  /** 看图取色：离开查看器，在整个图库里只找这一种。 */
  findEverywhere: (hex: string, cardId: string) => void;
};

export const ColorFindContext = createContext<ColorFind | null>(null);
