import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { LibraryInfo } from "../bindings/LibraryInfo";
import { createLibrary, errorText, isErrorCode } from "../ipc";
import { libraryFolderPreview } from "../library/CreateLibrary";
import { useNewLibraryLocation } from "../library/useNewLibraryLocation";
import { logFailure } from "../runLog";
import { updateGuide } from "../state/onboarding";
import { PathText } from "../ui/PathText";
import { useToast } from "../ui/Toast";
import painting from "./art/lubov.webp";
import { PAINTING } from "./credits";
import { STEPS } from "./flow";

/**
 * 第一次打开时的开场：先说清接下来做哪五步，再开始或跳过。两种都会按默认位置新建图库，
 * 跳过只是把教程关掉，不碰任何设置（开机启动与关窗方式到“关窗”那一步才问）。
 */
export function GuideOpening({
  onCreated,
  onBusyChange,
  onOpenExisting,
}: {
  onCreated: (library: LibraryInfo) => void;
  onBusyChange: (busy: boolean) => void;
  onOpenExisting: () => void;
}) {
  const { t } = useTranslation(["guide", "library", "errors"]);
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const report = (error: string) => toast.error(t("opening.failed", { error }));
  const { parent, picking, choose, remember } = useNewLibraryLocation(report);
  const busy = creating || picking;
  const name = t("library:create.defaultName");

  const go = async (skip: boolean) => {
    if (!parent || busy) return;
    setCreating(true);
    onBusyChange(true);
    try {
      const library = await createLibrary(parent, name);
      remember();
      // 先记下“关掉了”再进图库，教程条不会闪一下。
      if (skip) await updateGuide({ kind: "close" }).catch((error) => logFailure("skip guide", error));
      onCreated(library);
    } catch (error) {
      report(isErrorCode(error, "notEmpty") ? t("errors:createLibraryNotEmpty") : errorText(error));
    } finally {
      setCreating(false);
      onBusyChange(false);
    }
  };

  return (
    <section className="guide-opening" aria-labelledby="guide-opening-title">
      <div className="guide-opening-text">
        <h1 id="guide-opening-title">{t("opening.title")}</h1>
        <p className="guide-opening-lead">{t("opening.lead")}</p>
        <ol className="guide-opening-steps">
          {STEPS.map((step) => (
            <li key={step}>
              <b>{t(`step.${step}`)}</b>
              <span>{t(`how.${step}`)}</span>
            </li>
          ))}
        </ol>
        <div className="guide-opening-go">
          <button
            type="button"
            className="k-btn is-primary is-lg"
            disabled={!parent || busy}
            onClick={() => void go(false)}
          >
            <span className="k-label">{t("opening.start")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-lg is-quiet"
            disabled={!parent || busy}
            onClick={() => void go(true)}
          >
            <span className="k-label">{t("opening.skip")}</span>
          </button>
        </div>
        <dl className="guide-opening-place">
          <div>
            <dt>{t("opening.place")}</dt>
            <dd>
              {parent && <PathText path={libraryFolderPreview(parent, name)} />}
              <button type="button" className="guide-link" disabled={busy} onClick={() => void choose()}>
                {t("opening.change")}
              </button>
            </dd>
          </div>
          <div>
            <dt>{t("opening.used")}</dt>
            <dd>
              <button type="button" className="guide-link" disabled={busy} onClick={onOpenExisting}>
                {t("opening.open")}
              </button>
            </dd>
          </div>
        </dl>
      </div>
      <figure className="guide-opening-art">
        <img src={painting} alt="" draggable={false} />
        <figcaption>{t("opening.artBy", PAINTING)}</figcaption>
      </figure>
    </section>
  );
}
