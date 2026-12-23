import { TrashOrigin } from "../library/TrashWall";
// 图片墙上的一张卡片：缩略图、占位图与来源按钮。
import { Fragment } from "react";
import type { DragEvent, KeyboardEvent, MouseEvent, MutableRefObject, ReactNode } from "react";
import { Check, GalleryVerticalEnd, ImageOff, Layers } from "kubai-icons-react/line";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { thumbnailUrl } from "../ipc";
import { i18n } from "../i18n";
import type { Box, WallCardItemProps } from "./core";
import { cardInset } from "./imageSets";
import { stackPaper } from "./stackPaper";
import { cardThumbnail } from "./thumbnailTier";
import type { BrowserCard, imageDragMode } from "./wallShared";
import { markThumbnailFailed, markThumbnailShown } from "../startupTiming";
import { Tip } from "../ui/Tip";

/**
 * 缩略图到达的标记直接写在节点上，不经 React 渲染（滚动时不为每张图重渲染）。
 * 重新挂载时已在浏览器缓存里的图直接显示，不再淡入；其余到达后淡入、盖住占位图。
 */
export const markCachedThumbnail = (img: HTMLImageElement | null) => {
  if (!img) return;
  if (img.complete && img.naturalWidth > 0) img.dataset.loaded = "instant";
  // 卡片离开挂载范围时缩略图还没到：撤掉地址，浏览器放弃这次请求，不再替已经看不见的卡片取图（#123）。
  return () => {
    // 等提交完成，避开 StrictMode 在节点仍挂着时重放 ref。
    queueMicrotask(() => {
      if (!img.isConnected && !img.complete) img.removeAttribute("src");
    });
  };
};
export const markThumbnailLoaded = (e: { currentTarget: HTMLImageElement }) => {
  delete e.currentTarget.dataset.error;
  if (!e.currentTarget.dataset.loaded) e.currentTarget.dataset.loaded = "fade";
  markThumbnailShown();
};
export const markThumbnailError = (e: { currentTarget: HTMLImageElement }) => {
  if (e.currentTarget.dataset.error) return;
  delete e.currentTarget.dataset.loaded;
  e.currentTarget.dataset.error = "true";
  markThumbnailFailed();
};

const SOURCES_ICON = <Layers size={11} strokeWidth={2} trigger="parent" aria-hidden="true" />;
const STACK_ICON = <GalleryVerticalEnd size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />;
const CHECK_ICON = <Check size={11} strokeWidth={2} trigger="parent" aria-hidden="true" />;
const BROKEN_ICON = <ImageOff size={20} strokeWidth={1.75} trigger="none" aria-hidden="true" />;

/** 卡片的事件处理；沿用的卡片元素读 ref 里的最新版本。 */
export type CardHandlers = {
  click: (card: BrowserCard, e: MouseEvent) => void;
  open: (card: BrowserCard) => void;
  cardKey: (card: BrowserCard, e: KeyboardEvent<HTMLElement>) => void;
  dragStart: (id: string, e: DragEvent) => void;
  inspect?: (card: WorkspaceCard) => void;
  openTray: (card: BrowserCard) => void;
  check: (card: BrowserCard) => void;
};

const markSheetLoaded = (e: { currentTarget: HTMLImageElement }) => {
  delete e.currentTarget.dataset.error;
  e.currentTarget.dataset.loaded ||= "fade";
};

const markSheetError = (e: { currentTarget: HTMLImageElement }) => {
  delete e.currentTarget.dataset.loaded;
  e.currentTarget.dataset.error = "true";
};

function picture(card: BrowserCard, thumbnailPx: number, veiled: boolean, sheet = false) {
  return (
    <>
      <img
        src={thumbnailUrl(cardThumbnail(card, thumbnailPx))}
        alt={i18n.t("wall:card.alt")}
        crossOrigin="anonymous"
        decoding="async"
        draggable={false}
        ref={markCachedThumbnail}
        onLoad={sheet ? markSheetLoaded : markThumbnailLoaded}
        onError={sheet ? markSheetError : markThumbnailError}
      />
      {card.placeholder && !veiled && (
        <div
          className="card-placeholder"
          aria-hidden="true"
          style={{ backgroundImage: `url("${card.placeholder}")` }}
        />
      )}
      {!sheet && !veiled && (
        <div className="card-error" aria-hidden="true">
          {BROKEN_ICON}
          <span className="k-description">{i18n.t("wall:card.loadFailed")}</span>
        </div>
      )}
    </>
  );
}

function stackFace(
  card: BrowserCard,
  b: Box,
  inset: number,
  uiScale: number,
  thumbnailPx: number,
  veiled: boolean,
  veiledPages: string,
) {
  const hidden = new Set(veiledPages.split(" "));
  const pages = card.set!.pages;
  const face = { w: b.w - inset * 2, h: b.h - inset * 2 };
  const sheets = stackPaper(
    card.set!.key,
    pages.map((page) => ({ w: page.width, h: page.height })),
    face,
    1 / uiScale,
  );
  const pose = ({ x, y, r }: { x: number; y: number; r: number }) =>
    `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${r.toFixed(2)}deg)`;
  return (
    <>
      <div
        className="stack-contact"
        aria-hidden="true"
        style={{
          left: `${inset + 8}px`,
          width: `${face.w - 16}px`,
          top: `${inset + face.h - 9}px`,
          ["--weight" as string]: 0.4 + sheets.length * 0.15,
        }}
      />
      {sheets.map((sheet) => {
        const page = pages[sheet.page];
        return (
          <div
            key={page.id}
            className="stack-sheet"
            aria-hidden="true"
            data-veiled={veiled || hidden.has(page.id)}
            style={{
              left: `${inset}px`,
              top: `${inset}px`,
              width: `${sheet.w}px`,
              height: `${sheet.h}px`,
              ["--rest" as string]: pose(sheet.rest),
              ["--hot" as string]: pose(sheet.hot),
            }}
          >
            {picture(page, thumbnailPx, veiled || hidden.has(page.id), true)}
          </div>
        );
      })}
      <div
        className="stack-cover"
        data-wall-cover=""
        style={{ left: `${inset}px`, top: `${inset}px`, width: `${face.w}px`, height: `${face.h}px` }}
      >
        {picture(card, thumbnailPx, veiled)}
      </div>
    </>
  );
}

export function wallCardNode({
  card,
  thumbnailPx,
  b,
  landing,
  veiled,
  leaving,
  selected,
  dragMode,
  cardHandlers,
  lastOpened,
  trayPage = 0,
  uiScale = 1,
  veiledPages = "",
  itemProps,
  toggleSelect,
}: {
  card: BrowserCard;
  thumbnailPx: number;
  b: Box;
  landing: boolean;
  veiled: boolean;
  leaving: boolean;
  selected: ReadonlySet<string>;
  dragMode: ReturnType<typeof imageDragMode>;
  cardHandlers: MutableRefObject<CardHandlers>;
  lastOpened: MutableRefObject<string | null>;
  trayPage?: number;
  uiScale?: number;
  veiledPages?: string;
  itemProps?: WallCardItemProps;
  toggleSelect?: () => void;
}): ReactNode {
  const sources = card.libraryId && card.imageId ? (card.sources ?? []) : [];
  const stack = card.set && trayPage === 0 ? card.set : null;
  const count = stack ? stack.pages.length : 0;
  const corner = stack ? cardInset(card, b.w, uiScale) : 0;
  const coreItemProps: WallCardItemProps = itemProps ?? {
    "data-wall-item": card.id,
    onClick: (e) => cardHandlers.current.click(card, e),
    onKeyDown: (e) => cardHandlers.current.cardKey(card, e),
    onDragStart: (e) => cardHandlers.current.dragStart(card.id, e),
  };
  return (
    <Fragment key={card.id}>
      <div
        className={`card${stack ? " is-stack" : ""}${trayPage ? " is-tray-page" : ""}${landing ? " is-arriving" : ""}`}
        data-id={card.id}
        data-keep-focus-on-undo=""
        {...coreItemProps}
        aria-selected={selected.has(card.id)}
        role="option"
        tabIndex={0}
        data-veiled={veiled}
        data-leaving={leaving}
        draggable={
          dragMode === "library" ||
          (dragMode === "connected" && (card.sources?.some((source) => !source.unavailable) ?? false))
        }
        style={{
          left: `${b.x}px`,
          top: `${b.y}px`,
          width: `${b.w}px`,
          height: `${b.h}px`,
          ...(stack && { ["--stack-inset" as string]: `${corner}px` }),
        }}
      >
        {stack
          ? stackFace(card, b, corner, uiScale, thumbnailPx, veiled, veiledPages)
          : picture(card, thumbnailPx, veiled)}
        <TrashOrigin id={card.libraryId} />
      </div>
      {trayPage > 0 && (
        <button
          type="button"
          role="checkbox"
          className="card-check"
          data-card={card.id}
          data-wall-control={card.id}
          data-wall-badge="top-start"
          aria-checked={selected.has(card.id)}
          aria-label={i18n.t("wall:card.pageLabel", { page: trayPage })}
          data-kubai-trigger
          style={{ left: `${b.x + b.w - 28}px`, top: `${b.y + 6}px` }}
          onClick={(e) => {
            e.stopPropagation();
            if (toggleSelect) toggleSelect();
            else cardHandlers.current.check(card);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") e.stopPropagation();
          }}
        >
          {CHECK_ICON}
        </button>
      )}
      {count >= 2 && (
        <button
          type="button"
          className="card-count"
          data-card={card.id}
          data-wall-control={card.id}
          data-wall-badge="top-start"
          aria-label={i18n.t("wall:card.stackLabel", { count })}
          aria-expanded={false}
          data-kubai-trigger
          style={{ left: `${b.x + corner + 6}px`, top: `${b.y + corner + 6}px` }}
          onClick={(e) => {
            e.stopPropagation();
            cardHandlers.current.openTray(card);
          }}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {STACK_ICON}
          <span className="k-label">{count}</span>
        </button>
      )}
      {sources.length >= 2 && (
        <Tip label={i18n.t("wall:card.sourcesTitle", { count: sources.length })}>
          <button
            type="button"
            className="card-sources"
            data-card={card.id}
            data-wall-control={card.id}
            data-wall-badge="bottom-end"
            aria-label={i18n.t("wall:card.sourcesLabel", { count: sources.length })}
            data-kubai-trigger
            style={{ left: `${b.x + b.w - corner - 8}px`, top: `${b.y + b.h - corner - 8}px` }}
            onClick={(e) => {
              e.stopPropagation();
              lastOpened.current = card.id;
              cardHandlers.current.inspect?.(card as WorkspaceCard);
            }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {SOURCES_ICON}
            <span className="k-label">{i18n.t("wall:card.sourcesCount", { count: sources.length })}</span>
          </button>
        </Tip>
      )}
    </Fragment>
  );
}
