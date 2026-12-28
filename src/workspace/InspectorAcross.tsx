import { useTranslation } from "react-i18next";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { stripAddress } from "../library/SharedDetails";
import type { LibraryShare } from "./splitByLibrary";

const SAMPLES = 3;

/** 选中的图不在同一个图库：说清楚为什么不能一起整理，点一个图库就只留它的图。 */
export function InspectorAcross({
  count,
  shares,
  several,
  safe,
  onKeep,
}: {
  count: number;
  shares: LibraryShare[];
  several: number;
  safe: boolean;
  onKeep: (share: LibraryShare) => void;
}) {
  const { t } = useTranslation("workspace", { keyPrefix: "inspector.across" });
  return (
    <section className="insp-across" aria-label={t("title", { count })}>
      <h2 className="insp-headline">{t("title", { count })}</h2>
      <p className="k-description is-body">
        {t("reason")}
        {shares.length > 0 && t("choose")}
      </p>
      {shares.map((share) => (
        <button key={share.libraryId} type="button" className="insp-share" onClick={() => onKeep(share)}>
          <span className="insp-share-text">
            <b>{share.libraryName}</b>
            <span className="k-description">{t("keep", { count: share.cards.length })}</span>
          </span>
          <span className="insp-share-images" aria-hidden="true">
            {/* 安全模式一开，成人图当场收起，不等选择跟着图片墙去掉它们。 */}
            {share.cards
              .filter((card) => !(safe && card.adult))
              .slice(0, SAMPLES)
              .map((card) => (
                <img
                  key={card.id}
                  src={thumbnailUrl(stripAddress(share.libraryId, card.imageId))}
                  alt=""
                  crossOrigin="anonymous"
                  draggable={false}
                />
              ))}
          </span>
        </button>
      ))}
      {several > 0 && <p className="k-description">{t("several", { count: several })}</p>}
    </section>
  );
}
