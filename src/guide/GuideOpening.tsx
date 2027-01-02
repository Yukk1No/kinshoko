// 第一次打开：左边说清楚教程有什么、图库放哪里，右边是还只有线稿的那张画。
// 两个按钮都会在“图片”文件夹里建好图库，跳过的人也能直接开始用；跳过不写任何设置。
import { ChevronLeft } from "kubai-icons-react/line";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LibraryInfo } from "../bindings/LibraryInfo";
import { createLibrary, errorText } from "../ipc";
import { useNewLibraryLocation } from "../library/useNewLibraryLocation";
import { logFailure } from "../runLog";
import { updateGuide } from "../state/onboarding";
import { BrandMark } from "../ui/BrandMark";
import { PathText } from "../ui/PathText";
import { WinCtrls } from "../ui/WinCtrls";
import { Painting } from "./Painting";

export function GuideOpening({ onCreated }: { onCreated: (library: LibraryInfo) => void }) {
  const { t } = useTranslation("guide");
  const title = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 去开已有的图库了：露出正式的欢迎页，留一条回来的路。 */
  const [existing, setExisting] = useState(false);
  const place = useNewLibraryLocation(setError);
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!existing) start.current?.focus({ preventScroll: true });
  }, [existing]);

  const create = async (skip: boolean) => {
    if (!place.parent) return void place.choose();
    setBusy(true);
    setError(null);
    try {
      const library = await createLibrary(place.parent, t("open.libraryName"));
      place.remember();
      // 先记下不看，再换到图片墙，教程条就不会跟出来。
      if (skip) await updateGuide({ kind: "close" }).catch((failure) => logFailure("updateGuide", failure));
      onCreated(library);
    } catch (failure) {
      setError(t("open.failed", { error: errorText(failure) }));
      setBusy(false);
    }
  };

  if (existing)
    return (
      <button type="button" className="guide-return k-btn" onClick={() => setExisting(false)} data-kubai-trigger>
        <ChevronLeft size={13} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
        {t("open.back")}
      </button>
    );
  return (
    <section className="guide-open" aria-labelledby={title}>
      <div className="guide-open-drag" data-tauri-drag-region />
      <div className="guide-open-controls">
        <WinCtrls />
      </div>
      <div className="guide-open-words">
        <p className="guide-open-brand">
          <BrandMark size={28} />
          Kinshoko
        </p>
        <h1 id={title}>{t("open.title")}</h1>
        <p className="guide-open-lead">{t("open.lead")}</p>
        <div className="guide-open-go">
          <button
            ref={start}
            type="button"
            className="k-btn is-primary is-lg"
            disabled={busy}
            onClick={() => void create(false)}
          >
            {t("open.start")}
          </button>
          <button type="button" className="k-btn is-lg" disabled={busy} onClick={() => void create(true)}>
            {t("open.skip")}
          </button>
        </div>
        {error && (
          <p className="k-error-text" role="alert">
            {error}
          </p>
        )}
        <dl className="guide-open-place">
          <div>
            <dt>{place.parent ? t("open.place") : t("open.noPlace")}</dt>
            <dd>
              {place.parent && <PathText path={place.parent} />}
              <button
                type="button"
                className="k-btn is-quiet is-sm"
                disabled={busy || place.picking}
                onClick={() => void place.choose()}
              >
                {place.parent ? t("open.change") : t("open.choose")}
              </button>
            </dd>
          </div>
          <div>
            <dt>{t("open.used")}</dt>
            <dd>
              <button type="button" className="k-btn is-quiet is-sm" disabled={busy} onClick={() => setExisting(true)}>
                {t("open.existing")}
              </button>
            </dd>
          </div>
        </dl>
      </div>
      <div className="guide-open-canvas">
        <Painting done={0} />
      </div>
    </section>
  );
}
