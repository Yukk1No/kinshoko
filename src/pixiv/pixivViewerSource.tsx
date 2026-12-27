import { type CSSProperties, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { returnFocusToViewer } from "../viewer/ViewerParts";
import { loadImageSize } from "./imageSize";
import { knownPageSizes, type PageSize } from "./pageSizes";

const MAX_IMAGES = 256;

/** 两种尺寸按各自的地址独立淘汰，读到或重新量到的都移到末尾。 */
function imageCache<T>() {
  const entries = new Map<string, T>();
  function set(url: string, value: T) {
    entries.delete(url);
    entries.set(url, value);
    if (entries.size > MAX_IMAGES) entries.delete(entries.keys().next().value!);
  }
  return {
    set,
    get(url: string) {
      const value = entries.get(url);
      if (value !== undefined) set(url, value);
      return value;
    },
  };
}

/** 原图读完后量到的像素尺寸（按地址记）：再看这一页时一开始就按真尺寸排。 */
const originalSizes = imageCache<PageSize>();
/** 预览图的比例（按地址记）：pixiv 只给第一页的尺寸，其余各页先按预览图的比例排。 */
const previewRatios = imageCache<number>();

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
  // A decoded URL can be requested again immediately, but a new img still needs its own decode.
  const [decoded, setDecoded] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const originalRef = useCallback((image: HTMLImageElement | null) => {
    if (!image) setReady(false);
  }, []);
  const [failed, setFailed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  /** 原图在这一页停够了才去读（打开查看器时的那一页立刻读）。 */
  const [requested, setRequested] = useState<string | null>(original);
  const exact = original ? originalSizes.get(original) : undefined;
  const mount = requested === original || decoded === original || !!exact;
  useEffect(() => {
    if (!original || mount) return;
    const timer = window.setTimeout(() => setRequested(original), ORIGINAL_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [original, mount]);
  // 其余各页的比例：已量过托盘的用托盘的；否则读一下预览图（墙上多半已经读过，在缓存里）。
  const known = knownPageSizes(work)?.[page];
  const needRatio = page > 0 && !!preview && !known && !exact;
  const ratio = known ? known.height / known.width : needRatio ? previewRatios.get(preview) : undefined;
  // 读不出时本次按第一页排；离开就忘掉，折返时还能补测。
  const [measured, setMeasured] = useState<string | null>(null);
  if (measured && measured !== preview) setMeasured(null);
  useEffect(() => {
    if (!needRatio || ratio !== undefined) return;
    let alive = true;
    void loadImageSize(preview)
      // 忽略失败：本次按封面比例排，折返时补测。
      .catch(() => null)
      .then((size) => {
        if (size && size.width > 0 && size.height > 0) previewRatios.set(preview, size.height / size.width);
        if (alive) setMeasured(preview);
      });
    return () => {
      alive = false;
    };
  }, [needRatio, preview, ratio]);

  const first = { width: Math.max(1, work.width), height: Math.max(1, work.height) };
  const sized = !needRatio || ratio !== undefined || measured === preview;
  const natural: PageSize =
    exact ??
    (page === 0 || ratio === undefined
      ? first
      : { width: first.width, height: Math.max(1, Math.round(first.width * ratio)) });

  const isFailed = !!original && failed === original;
  /** 原图读完、解码完才换上：换图那一帧不空白。 */
  const swapIn = (image: HTMLImageElement, loaded: string) => {
    const done = () => {
      if (!image.isConnected) return;
      if (image.naturalWidth > 0 && image.naturalHeight > 0)
        originalSizes.set(loaded, { width: image.naturalWidth, height: image.naturalHeight });
      setDecoded(loaded);
      setReady(true);
    };
    image.decode().then(done, () => {
      if (image.isConnected) setFailed(loaded);
    });
  };
  return {
    original: mount ? original : null,
    originalRef,
    preview,
    natural,
    sized,
    ready: ready && decoded === original && !isFailed,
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
          ref={source.originalRef}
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
          <button
            type="button"
            className="k-btn is-sm"
            onClick={(event) => {
              returnFocusToViewer(event.currentTarget);
              source.onRetry();
            }}
          >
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
