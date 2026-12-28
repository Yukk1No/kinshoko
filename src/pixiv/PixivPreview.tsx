import { ImageOff } from "kubai-icons-react/line";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { onPaletteImageLoad } from "../library/usePalette";
import { useSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { WallActiveContext } from "./PixivInspector";

const BROKEN_ICON = <ImageOff size={20} strokeWidth={1.75} trigger="none" aria-hidden="true" />;

/** pximg handles transient failures. A later successful palette read can still repair a failed img. */
function RetryPreview({ src, retry }: { src: string; retry: () => void }) {
  const [status] = useSubscriptionStatus();
  const until = status?.backoffUntil;
  const enabled = status?.enabled;
  const active = useContext(WallActiveContext);
  const deferred = useRef(false);
  useEffect(() => {
    const wait = Math.max(0, (until ?? 0) - Date.now());
    const resume = deferred.current;
    deferred.current = !active || wait > 0;
    if (!active || enabled === false) return;
    if (wait || resume) {
      const timer = window.setTimeout(retry, wait);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    onPaletteImageLoad(src, retry, controller.signal);
    window.addEventListener("online", retry, { signal: controller.signal });
    return () => controller.abort();
  }, [active, enabled, until, src, retry]);
  return null;
}

type PreviewRequest = { src: string | null; attempt: number; state: "normal" | "failed" | "retrying" };

/**
 * 墙和托盘共用。详情能从同一地址取色，也不会让已失败的 img 再读一次。
 * 只换 img，不动卡片的选择和焦点；重读期间保留遮盖和读屏说明，直到新图真的读到。
 */
export function usePixivPreview(src: string | null, { lazy = false, hidden = false } = {}) {
  const { t } = useTranslation("wall");
  const active = useContext(WallActiveContext);
  const [request, setRequest] = useState<PreviewRequest>({ src, attempt: 0, state: "normal" });
  if (request.src !== src) setRequest({ src, attempt: 0, state: "normal" });
  const retry = useCallback(() => {
    setRequest((last) => (last.state === "failed" ? { ...last, attempt: last.attempt + 1, state: "retrying" } : last));
  }, []);
  const canRetry = request.state === "failed" && !hidden;
  const message = request.state === "normal" ? undefined : t("card.loadFailed");
  return {
    // 捕获阶段顺带重读，不拦截墙原有的单击选择和再次单击打开。
    cardProps: { "aria-description": message, onClickCapture: canRetry && active ? retry : undefined },
    preview: src && (
      <>
        <img
          key={`${src}#${request.attempt}`}
          src={src}
          alt=""
          loading={lazy ? "lazy" : undefined}
          decoding="async"
          draggable={false}
          onLoad={() => {
            if (request.state !== "normal") setRequest({ ...request, state: "normal" });
          }}
          onError={() => setRequest({ ...request, state: "failed" })}
        />
        {message && (
          <div className="pw-card-error" aria-hidden="true">
            {BROKEN_ICON}
            <span className="k-description">{message}</span>
          </div>
        )}
        {canRetry && <RetryPreview src={src} retry={retry} />}
      </>
    ),
  };
}
