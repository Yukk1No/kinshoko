import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { TaggingFailure } from "../bindings/TaggingFailure";
import { formatMoment } from "../i18n/format";
import { InspectorTray } from "../shell/InspectorDetails";
import { OutsideLink, PixivSource } from "../subscriptions/PixivSource";
import { Disclosure } from "../ui/Disclosure";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { FolderDirectory } from "./FolderDirectory";
import { RatingSelect } from "./RatingSelect";

/** 这张图没有完成自动标签（#475）：一行状态与重试，原因在悬停提示。紧跟在标签面板下面。 */
function TaggingUnfinished({ failure, edit }: { failure: TaggingFailure; edit: (edits: ImageEdit[]) => void }) {
  const { t } = useTranslation("inspector");
  return (
    <div className="insp-tagging">
      <Tip label={t(`tagging.${failure}`)}>
        <span className="k-list-desc is-warn">
          <WarnIcon size={13} />
          {t("tagging.unfinished")}
        </span>
      </Tip>
      <button type="button" className="k-btn is-quiet is-sm is-warn" onClick={() => edit([{ kind: "retryTagging" }])}>
        <span className="k-label">{t("tagging.retry")}</span>
      </button>
    </div>
  );
}

const isWebLink = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url);
const hostOf = (url: string) => new URL(url).host.replace(/^www\./, "");
const isPixiv = (url: string) => /(?:^|\.)pixiv\.net$/.test(hostOf(url));

/** 收进的日期，2026-12-20；几点几分在悬停提示和文件信息里。 */
function dayOf(at: number) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** 来源一行：pixiv 的图能在软件里看作品和画师；别的网站只写域名。没有来源网址时整行不出现，记下的文字在文件信息里。 */
function Source({ libraryId, detail, ready }: { libraryId: string; detail: ImageDetail; ready: boolean }) {
  const { t } = useTranslation("inspector");
  const links = detail.sourceLinks.filter(isWebLink);
  const workId = detail.deletedAt === null ? detail.pixivWorkId : undefined;
  if (!workId && links.length === 0) return null;
  return (
    <>
      <dt>{t("links.title")}</dt>
      <dd className="insp-source">
        {workId ? (
          <PixivSource
            libraryId={libraryId}
            imageId={detail.id}
            expectedWorkId={workId}
            url={links.find(isPixiv) ?? `https://www.pixiv.net/artworks/${workId}`}
            ready={ready}
          />
        ) : (
          <OutsideLink url={links[0]} name={hostOf(links[0])} />
        )}
      </dd>
    </>
  );
}

/** 只选中一张时，标签下面的内容：来源、位置、分级与收进日期的托盘，备注，以及收起来的文件信息。 */
export function ImageFacts({
  libraryId,
  detail,
  edit,
  note,
  safeMode,
  ready,
  stale = false,
}: {
  libraryId: string;
  detail: ImageDetail;
  edit: (edits: ImageEdit[]) => void;
  note: ReactNode;
  safeMode: boolean;
  /** 详情是最新的，去 pixiv 的动作可以用；重读途中点了不算。 */
  ready: boolean;
  /** 已选中别的图、它的详情还没到：先留着这张的，但不能操作。 */
  stale?: boolean;
}) {
  const { t } = useTranslation("inspector");
  const moment = formatMoment(detail.collectedAt);
  const day = dayOf(detail.collectedAt);
  return (
    <div className="selection-detail insp-single" aria-busy={stale} inert={stale}>
      {detail.versions.previous && <p className="selection-version">{t("file.newVersion")}</p>}
      {detail.versions.newer.length > 0 && <p className="selection-version">{t("file.oldVersion")}</p>}
      {detail.taggingFailure && <TaggingUnfinished failure={detail.taggingFailure} edit={edit} />}
      <InspectorTray>
        <Source libraryId={libraryId} detail={detail} ready={ready} />
        <FolderDirectory libraryId={libraryId} detail={detail} safeMode={safeMode} />
        <dt>{t("rating.title")}</dt>
        <dd className="insp-rating">
          <RatingSelect rating={detail.rating} edit={edit} />
          <Tip label={t("file.collectedAt", { moment })} align="end">
            <time dateTime={day}>{day}</time>
          </Tip>
        </dd>
      </InspectorTray>
      {note}
      <Disclosure
        className="insp-file-info"
        label={
          <>
            {t("file.info")}
            <span className="insp-file-brief">{detail.originalName}</span>
          </>
        }
      >
        <dl className="insp-facts">
          <dt>{t("file.name")}</dt>
          <dd className="insp-file-original">{detail.originalName}</dd>
          <dt>{t("file.size")}</dt>
          <dd>
            {detail.width} × {detail.height}
          </dd>
          <dt>{t("file.collected")}</dt>
          <dd>{moment}</dd>
          {detail.sourceLinks.length > 0 && (
            <>
              <dt>{t("links.title")}</dt>
              <dd>
                <ul className="insp-links" aria-label={t("links.label")}>
                  {detail.sourceLinks.map((url) => (
                    <li key={url}>
                      {isWebLink(url) ? (
                        <a href={url} target="_blank" rel="noreferrer">
                          {url}
                        </a>
                      ) : (
                        <span>{url}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          )}
        </dl>
      </Disclosure>
    </div>
  );
}
