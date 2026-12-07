// 缩略图档位：与 `crates/kinshoko-core/src/fidelity/mod.rs` 的 `THUMBNAIL_TIERS` 相同，两边一起改。
// 工作区的卡片不带缩略图地址，图片墙按卡片的来源与档位自己拼（#313），换档位不必重新浏览。
import type { BrowserCard } from "./wallShared";

const TIERS = [128, 192, 256, 384, 512, 768, 1024, 1536, 2048] as const;
export const THUMBNAIL_PIPELINE = "v2";
export const THUMBNAIL_MAX_WIDTH = TIERS[TIERS.length - 1];

/** 不小于 px 的最小档位；超过最大档位时取最大档位。 */
export function thumbnailTier(px: number): number {
  return TIERS.find((tier) => tier >= px) ?? TIERS[TIERS.length - 1];
}

/** 卡片的缩略图地址（`thumb` 协议的路径）：工作区的卡片按显示用的来源与档位拼出，与后端相同。 */
export function cardThumbnail(card: BrowserCard, px: number): string {
  return `${card.libraryId}/${card.imageId}/${thumbnailTier(px)}`;
}
