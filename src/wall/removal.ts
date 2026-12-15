// 整理让卡片离开当前视图时先把它们从墙上移走（#290），后端没做成的再放回；每次移走都说明为什么（#181）。
import type { RefObject } from "react";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { BrowserCard, RemovalIntent, WallHandle } from "./wallShared";

/** 一份来源：哪个图库里的哪张图。 */
export type SourceRef = { libraryId: string; imageId: string };

/** 先移走卡片，返回结束函数：后端做完后带上没做成的卡片调用（全部做成时为空），它们放回原位。 */
export type RemoveCards = (cards: BrowserCard[], intent: RemovalIntent) => (failed: BrowserCard[]) => void;

/**
 * 写入前先从墙上移走会离开视图的卡片：`gone` 说明哪些来源这次要整理掉。返回结束函数，写完后带上判断
 * “哪份来源没做成”的函数调用，一定要调用（全部做成时传 `() => false`），否则墙一直不翻下一页。
 */
export type RemoveFromWall = (gone: (source: SourceRef) => boolean) => (failed: (source: SourceRef) => boolean) => void;

/** 这次整理对应的离开原因：移到回收站与恢复让卡片离开视图，其他整理不移走卡片。 */
export function removalIntent(edits: readonly ImageEdit[]): RemovalIntent | null {
  if (edits.length !== 1) return null;
  return edits[0].kind === "delete" ? "trash" : edits[0].kind === "restore" ? "restore" : null;
}

/**
 * 这些来源整理掉后卡片离开当前视图：它没有别的来源仍符合这个视图（例如另一个图库里那份没进回收站）。
 * 卡片没带来源列表时按它显示的那份算。
 */
export function leavesView(card: BrowserCard, gone: (source: SourceRef) => boolean): boolean {
  const sources = card.sources ?? [];
  if (!sources.length) return gone(card);
  return sources.every((source) => !source.matches || gone(source));
}

/**
 * 从这些卡片里移走整理后会离开视图的那些，返回结束函数：没做成的来源让卡片留在视图里时，把卡片放回原位。
 * 没有 `removeCards`（墙不在）时只返回空的结束函数。
 */
export function removeLeaving(
  cards: readonly BrowserCard[],
  gone: (source: SourceRef) => boolean,
  intent: RemovalIntent,
  removeCards: RemoveCards | undefined,
): (failed: (source: SourceRef) => boolean) => void {
  const moved = cards.filter((card) => leavesView(card, gone));
  const putBack = moved.length ? removeCards?.(moved, intent) : undefined;
  return (failed) => putBack?.(moved.filter((card) => !leavesView(card, (s) => gone(s) && !failed(s))));
}

/** 墙上已读到、属于这份冻结选择的卡片（一摞按页算）。 */
export function loadedMembers(members: ReadonlySet<string>, loaded: readonly BrowserCard[]): BrowserCard[] {
  return loaded.flatMap((row) => (row.set?.pages ?? [row]).filter((leaf) => members.has(leaf.id)));
}

/** 用图片墙的 `remove` 移走卡片（按页的 id）。 */
export const wallRemover =
  (wall: RefObject<WallHandle | null>): RemoveCards =>
  (cards, intent) => {
    const putBack = wall.current?.remove(
      cards.map((card) => card.id),
      intent,
    );
    return (failed) => putBack?.(failed.map((card) => card.id));
  };
