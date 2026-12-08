import { type CSSProperties, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { loadImageSize } from "./imageSize";
import { knownPageSizes, type PageSize } from "./pageSizes";

/** 原图读完后量到的像素尺寸（按地址记）：再看这一页时一开始就按真尺寸排。 */
const originalSizes = new Map<string, PageSize>();
/** 预览图的比例（按地址记）：pixiv 只给第一页的尺寸，其余各页先按预览图的比例排。 */
const previewRatios = new Map<string, number>();

/** 翻页时原图晚这么久才去读：连按方向键时不为一路翻过的每一页都读整张原图（WebView2 不取消被换掉的请求）。 */
export const ORIGINAL_DWELL_MS = 150;

/**
 * 订阅页查看器的图像来源（#735）：pixiv 的图经后端转发（`pixivImageSrc`），不收进资料库、不走 ADR-0005 的
 * 资料库显示管线。原图读完之前用墙上已经读过的预览图代替（按同样的位置与大小摆），读完再换上；读不出时预览图留着，
 * 旁边是安静的“读取失败 / 重试”。
 *
 * `natural` 是这一页原图的像素尺寸：读完原图后是真尺寸；第一页用 pixiv 给的尺寸；其余各页先按预览图的比例、
 * 第一页的宽度估。比例还不知道时 `sized` 为假，先不摆图，只显示“正在读取”。
 */
export function usePixivViewerSource(work: PixivWork, page: number) {
  const current = work.pages[page];
  const original = pixivImageSrc(current?.original ?? current?.large ?? "");
  const preview = pixivImageSrc(current?.preview ?? "");
  const [ready, setReady] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  /** 原图在这一页停够了才去读（打开查看器时的那一页立刻读）。 */
  const [requested, setRequested] = useState<string | null>(original);
  const [, setMeasured] = useState(0);
  useEffect(() => {
    if (!original || requested === original) return;
    const timer = window.setTimeout(() => setRequested(original), ORIGINAL_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [original, requested]);
  // 其余各页的比例：已量过托盘的用托盘的；否则读一下预览图（墙上多半已经读过，在缓存里）。
  const known = knownPageSizes(work)?.[page];
  const needRatio = page > 0 && !!preview && !known && !(original && originalSizes.has(original));
  useEffect(() => {
    if (!needRatio || !preview || previewRatios.has(preview)) return;
    let alive = true;
    const fallback = Math.max(1, work.height) / Math.max(1, work.width);
    void loadImageSize(preview).then((size) => {
      // 读不出预览图时按第一页的比例排。
      previewRatios.set(preview, size && size.width > 0 ? size.height / size.width : fallback);
      if (alive) setMeasured((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [needRatio, preview, work.width, work.height]);

  const first = { width: Math.max(1, work.width), height: Math.max(1, work.height) };
  const exact = original ? originalSizes.get(original) : undefined;
  const ratio = known ? known.height / known.width : preview ? previewRatios.get(preview) : undefined;
  const sized = !needRatio || ratio !== undefined;
  const natural: PageSize =
    exact ??
    (page === 0 || ratio === undefined
      ? first
      : { width: first.width, height: Math.max(1, Math.round(first.width * ratio)) });

  const isReady = !!original && ready === original;
  const isFailed = !!original && failed === original;
  /** 原图读完、解码完才换上：换图那一帧不空白。 */
  const swapIn = (image: HTMLImageElement, loaded: string) => {
    const done = () => {
      if (!image.isConnected) return;
      if (image.naturalWidth > 0 && image.naturalHeight > 0)
        originalSizes.set(loaded, { width: image.naturalWidth, height: image.naturalHeight });
      setReady(loaded);
    };
    image.decode().then(done, done);
  };
  return {
    original: requested === original ? original : null,
    preview,
    natural,
    sized,
    ready: isReady,
    failed: isFailed,
    retry,
    swapIn,
    onError: (src: string) => setFailed(src),
    onRetry: () => {
      setFailed(null);
      setRetry((n) => n + 1);
    },
  };
}

export type PixivViewerSource = ReturnType<typeof usePixivViewerSource>;

/** 舞台上的位图：原图、读完之前顶上的预览图，以及读取中 / 读取失败的说明。 */
export function PixivViewerImages({
  source,
  shown,
  placed,
  scale,
  flipped,
  hidden = false,
}: {
  source: PixivViewerSource;
  shown: boolean;
  /** 开合途中飞行元素代替舞台上的图：照常读取，只是不显示。 */
  hidden?: boolean;
  placed: CSSProperties;
  scale: number;
  flipped: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const { original, preview, ready, failed, sized } = source;
  const standIn = !ready && sized && !!preview;
  return (
    <>
      {shown && sized && original && !failed && (
        <img
          key={`${original}#${source.retry}`}
          className="viewer-image"
          src={original}
          alt={t("browse.viewerImage")}
          draggable={false}
          data-flipped={flipped || undefined}
          onLoad={(e) => source.swapIn(e.currentTarget, original)}
          onError={() => source.onError(original)}
          style={{
            ...placed,
            imageRendering: scale > 2 ? "pixelated" : "auto",
            visibility: ready && !hidden ? "visible" : "hidden",
          }}
        />
      )}
      {shown && standIn && (
        <img
          key={`stand-in:${preview}`}
          className="viewer-stand-in"
          src={preview!}
          alt=""
          aria-hidden="true"
          draggable={false}
          style={{ ...placed, visibility: hidden ? "hidden" : "visible" }}
        />
      )}
      {failed ? (
        <div className="viewer-message" role="alert">
          <p>{t("browse.viewerFailed")}</p>
          <button type="button" className="k-btn is-sm" onClick={source.onRetry}>
            <span className="k-label">{t("browse.retry")}</span>
          </button>
        </div>
      ) : (
        shown &&
        !ready &&
        !standIn && (
          <p className="viewer-message" role="status">
            {t("browse.loading")}
          </p>
        )
      )}
    </>
  );
}
