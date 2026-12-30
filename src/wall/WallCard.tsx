import { TrashOrigin } from "../library/TrashWall";
// 图片墙上的一张卡片：缩略图、占位图与四角的标记。
import { Fragment, useRef, useState } from "react";
import type { MutableRefObject, ReactNode } from "react";
import { GalleryVerticalEnd, ImageOff, Library } from "kubai-icons-react/line";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { thumbnailUrl } from "../ipc";
import { i18n } from "../i18n";
import type { Box, WallCardItemProps } from "./core";
import { cardInset } from "./imageSets";
import { type Pose, type Sheet, stackPaper } from "./stackPaper";
import { cardThumbnail } from "./thumbnailTier";
import type { BrowserCard, imageDragMode } from "./wallShared";
import { markThumbnailFailed, markThumbnailShown } from "../startupTiming";
import { CardCheck, CardMarks } from "../ui/CardMarks";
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
  e.currentTarget.dataset.loaded ||= "fade";
};

const SOURCES_ICON = <Library size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />;
const STACK_ICON = <GalleryVerticalEnd size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />;
const BROKEN_ICON = <ImageOff size={20} strokeWidth={1.75} trigger="none" aria-hidden="true" />;

/** 卡片的事件处理；沿用的卡片元素读 ref 里的最新版本。 */
export type CardHandlers = {
  inspect?: (card: WorkspaceCard) => void;
  openTray: (card: BrowserCard) => void;
};

/**
 * 卡片上的图。读不出来是少数，用组件自己的状态换成说明：好的卡片不多挂节点，到达仍只写在节点上、不重渲染。
 * 图只是透明、不用 visibility 藏：它的 alt 是这张卡片在读屏里的名称。一摞下面几层露得少，读不出来时留着占位图、不写字。
 */
function CardPicture({
  card,
  thumbnailPx,
  veiled,
  sheet = false,
}: {
  card: BrowserCard;
  thumbnailPx: number;
  veiled: boolean;
  sheet?: boolean;
}) {
  const src = thumbnailUrl(cardThumbnail(card, thumbnailPx));
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  // 衬页和遮蔽的图没有错误文字，转场也要知道它们读完了。换档重试不沿用旧地址的失败。
  const failed = failedSrc === src;
  /** 启动加载页等的是每张图有了结果：换档位后再到、再失败都不重复计。 */
  const settled = useRef(false);
  const settle = (mark: () => void) => {
    if (sheet || settled.current) return;
    settled.current = true;
    mark();
  };
  return (
    <>
      <img
        src={src}
        data-failed={failed ? "" : undefined}
        alt={i18n.t("wall:card.alt")}
        crossOrigin="anonymous"
        decoding="async"
        draggable={false}
        ref={markCachedThumbnail}
        onLoad={(e) => {
          markThumbnailLoaded(e);
          setFailedSrc(null);
          settle(markThumbnailShown);
        }}
        onError={(e) => {
          delete e.currentTarget.dataset.loaded;
          setFailedSrc(src);
          settle(markThumbnailFailed);
        }}
      />
      {card.placeholder && !veiled && (sheet || !failed) && (
        <div
          className="card-placeholder"
          aria-hidden="true"
          style={{ backgroundImage: `url("${card.placeholder}")` }}
        />
      )}
      {failed && !sheet && !veiled && (
        <div className="card-error">
          {BROKEN_ICON}
          <span className="k-description">{i18n.t("wall:card.loadFailed")}</span>
        </div>
      )}
    </>
  );
}

/** 两面墙共用接触阴影与纸层，只有图库提供逐页封印的衬图。 */
export function paperLayers(
  face: { w: number; h: number },
  inset: number,
  sheets: Sheet[],
  pictures?: { pages: BrowserCard[]; thumbnailPx: number; veiled: boolean; hidden: Set<string> },
) {
  const pose = ({ x, y, r }: Pose) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${r.toFixed(2)}deg)`;
  return (
    <>
      <div
        className={pictures ? "stack-contact k-media-contact" : "k-media-contact"}
        aria-hidden="true"
        style={{
          left: `${inset + 8}px`,
          width: `${face.w - 16}px`,
          top: `${inset + face.h - 9}px`,
          ["--weight" as string]: 0.4 + sheets.length * 0.15,
        }}
      />
      {sheets.map((sheet) => {
        const page = pictures?.pages[sheet.page];
        const sealed = pictures && page && (pictures.veiled || pictures.hidden.has(page.id));
        return (
          <div
            key={page?.id ?? sheet.page}
            className={pictures ? "stack-sheet k-media-sheet" : "k-media-sheet"}
            aria-hidden="true"
            data-veiled={sealed}
            style={{
              left: `${inset}px`,
              top: `${inset}px`,
              width: `${sheet.w}px`,
              height: `${sheet.h}px`,
              ["--rest" as string]: pose(sheet.rest),
              ["--hot" as string]: pose(sheet.hot),
            }}
          >
            {pictures && page && <CardPicture card={page} thumbnailPx={pictures.thumbnailPx} veiled={!!sealed} sheet />}
          </div>
        );
      })}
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
  selected: boolean;
  dragMode: ReturnType<typeof imageDragMode>;
  cardHandlers: MutableRefObject<CardHandlers>;
  lastOpened: MutableRefObject<string | null>;
  trayPage?: number;
  uiScale?: number;
  veiledPages?: string;
  itemProps: WallCardItemProps;
  toggleSelect: () => void;
}): ReactNode {
  const sources = card.libraryId && card.imageId ? (card.sources ?? []) : [];
  const stack = card.set && trayPage === 0 ? card.set : null;
  const count = stack ? stack.pages.length : 0;
  const corner = stack ? cardInset(card, b.w, uiScale) : 0;
  let face = <CardPicture card={card} thumbnailPx={thumbnailPx} veiled={veiled} />;
  if (stack) {
    const size = { w: b.w - 2 * corner, h: b.h - 2 * corner };
    const pages = stack.pages;
    const sheets = stackPaper(
      stack.key,
      pages.map((page) => ({ w: page.width, h: page.height })),
      size,
      1 / uiScale,
    );
    const hidden = new Set(veiledPages.split(" "));
    face = (
      <>
        {paperLayers(size, corner, sheets, { pages, thumbnailPx, veiled, hidden })}
        <div
          className="stack-cover"
          data-wall-cover=""
          style={{ left: corner, top: corner, width: size.w, height: size.h }}
        >
          {face}
        </div>
      </>
    );
  }
  return (
    <Fragment key={card.id}>
      <div
        className={`card${stack ? " is-stack" : ""}${trayPage ? " is-tray-page" : ""}${landing ? " is-arriving" : ""}`}
        data-id={card.id}
        data-tray-page={trayPage || undefined}
        data-keep-focus-on-undo=""
        {...itemProps}
        aria-selected={selected}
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
        {face}
        <TrashOrigin id={card.libraryId} />
      </div>
      {/* 遮着或正在封印的卡片不渲染角上的标记：这一层在遮罩上面，张数与图库数会露出来。 */}
      {!veiled && !leaving && (
        <CardMarks
          left={b.x}
          top={b.y}
          width={b.w}
          height={b.h}
          inset={corner}
          corners={{
            topStart: count >= 2 && (
              <button
                type="button"
                className="k-mark card-count"
                data-card={card.id}
                data-wall-control={card.id}
                aria-label={i18n.t("wall:card.stackLabel", { count })}
                aria-expanded={false}
                data-kubai-trigger
                onClick={(e) => {
                  e.stopPropagation();
                  cardHandlers.current.openTray(card);
                }}
              >
                {STACK_ICON}
                <span className="k-mark-text">{count}</span>
              </button>
            ),
            topEnd: (
              <CardCheck
                id={card.id}
                checked={selected}
                label={trayPage > 0 ? i18n.t("wall:card.pageLabel", { page: trayPage }) : i18n.t("wall:card.select")}
                onToggle={toggleSelect}
              />
            ),
            bottomStart: sources.length >= 2 && (
              <Tip label={i18n.t("wall:card.sourcesTitle", { count: sources.length })}>
                <button
                  type="button"
                  className="k-mark card-sources"
                  data-card={card.id}
                  data-wall-control={card.id}
                  aria-label={i18n.t("wall:card.sourcesLabel", { count: sources.length })}
                  data-kubai-trigger
                  onClick={(e) => {
                    e.stopPropagation();
                    lastOpened.current = card.id;
                    cardHandlers.current.inspect?.(card as WorkspaceCard);
                  }}
                >
                  {SOURCES_ICON}
                  <span className="k-mark-text">{i18n.t("wall:card.sourcesCount", { count: sources.length })}</span>
                </button>
              </Tip>
            ),
          }}
        />
      )}
    </Fragment>
  );
}
