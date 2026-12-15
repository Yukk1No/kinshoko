import { isTrashScope } from "../library/trashScope";
// 资料库图片墙专有操作：拖出参考图载荷、资料库快捷键命令与 Ctrl+V 剪贴板导入（#105）。
import type { DragEvent, KeyboardEvent } from "react";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { keymapRegistry } from "../keymap/registry";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { modalOpen } from "../ui/modal";
import { pagesOf } from "./imageSets";
import { DRAG_IMAGE_SOURCES, DRAG_IMAGES, type BrowserCard, type CardCommand } from "./wallShared";

/** 把拖动的参考图（整摞按页序展开）及各已连接图库来源写入 dataTransfer。 */
export function buildLibraryDragPayload(
  dragged: readonly BrowserCard[],
  workspaceScope: WorkspaceScope | undefined,
  e: DragEvent,
) {
  const draggedPages = pagesOf(dragged);
  const sourceIds =
    workspaceScope && "libraryId" in workspaceScope
      ? draggedPages.flatMap(
          (c) =>
            c.sources
              ?.filter((s) => s.libraryId === workspaceScope.libraryId && !s.unavailable)
              .map((s) => s.imageId) ?? [],
        )
      : dragged.flatMap((card) => (card.set ? card.set.pages.map((page) => page.id) : [card.id]));
  e.dataTransfer.setData(DRAG_IMAGES, JSON.stringify(sourceIds));
  const bySource: Record<string, string[]> = {};
  for (const source of draggedPages.flatMap((c) => c.sources ?? [])) {
    if (!source.unavailable) (bySource[source.libraryId] ??= []).push(source.imageId);
  }
  e.dataTransfer.setData(DRAG_IMAGE_SOURCES, JSON.stringify(bySource));
  e.dataTransfer.effectAllowed = "copyMove";
}

/** 处理单张卡片上的资料库快捷键：P 钉住、F1 框选、Del 移到回收站。 */
export function handleLibraryCardKey(
  card: BrowserCard,
  e: KeyboardEvent<HTMLElement>,
  resolveTargets: (id: string) => BrowserCard[],
  {
    scope,
    canActOnSelection,
    onCardCommand,
  }: {
    scope: BrowseScope;
    canActOnSelection: () => boolean;
    onCardCommand: ((command: CardCommand, cards: BrowserCard[], point: { x: number; y: number }) => void) | undefined;
  },
) {
  const command: CardCommand | null = keymapRegistry.matches("wall.pin", e.nativeEvent)
    ? "pin"
    : keymapRegistry.matches("wall.crop", e.nativeEvent)
      ? "crop"
      : keymapRegistry.matches("wall.trash", e.nativeEvent) && !isTrashScope(scope)
        ? "trash"
        : null;
  if (!command || !onCardCommand) return;
  e.preventDefault();
  if (!canActOnSelection()) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const acted = resolveTargets(card.id);
  onCardCommand(command, command === "crop" ? [card] : acted, {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  });
}

/** 处理容器级的资料库快捷键：Ctrl+C 复制图片。 */
export function handleLibraryWallKey(
  e: KeyboardEvent<HTMLDivElement>,
  resolveTargets: (id: string) => BrowserCard[],
  selectedCards: () => BrowserCard[],
  onCardCommand: ((command: CardCommand, cards: BrowserCard[], point: { x: number; y: number }) => void) | undefined,
  canActOnSelection: () => boolean,
) {
  if (!keymapRegistry.matches("wall.copy", e.nativeEvent) || !onCardCommand || !canActOnSelection()) return;
  const node = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-wall-item]") : null;
  const targetId = node?.dataset.wallItem;
  const acted = targetId ? resolveTargets(targetId) : selectedCards();
  if (!acted.length) return;
  e.preventDefault();
  const rect = (node ?? e.currentTarget).getBoundingClientRect();
  onCardCommand("copy", acted, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
}

const PASTE_KEYS = ["wall.paste"] as const;

/** Ctrl+V：从剪贴板导入（#105）。主窗口里焦点不在输入框、没有模态与查看器时都响应。 */
export function usePasteShortcut({
  onPaste,
  viewerOpen,
  getScroller,
}: {
  onPaste: (() => void) | undefined;
  viewerOpen: boolean;
  getScroller: () => HTMLDivElement | null;
}) {
  usePageKeymap(PASTE_KEYS, () => onPaste?.(), {
    disabled: !onPaste,
    when: () => {
      const el = getScroller();
      return !!el && !viewerOpen && !modalOpen() && !el.closest("[hidden], [inert]");
    },
  });
}
