import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Disclosure } from "../ui/Disclosure";
import { Tip } from "../ui/Tip";

// 图库单图与订阅作品共用的两样：托盘里的分级一行，纸底的“文件与详情”。

export const isWebLink = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url);

/** 日期，2026-12-20；几点几分在悬停提示和文件信息里。 */
function dayOf(at: number) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

/** 分级一行：左边是分级，行尾是日期（图库写收进，订阅写发布），`tip` 写明是哪一种、几点几分。 */
export function RatingRow({ at, tip, children }: { at: number; tip: string; children: ReactNode }) {
  const { t } = useTranslation("inspector");
  const day = dayOf(at);
  return (
    <>
      <dt>{t("rating.title")}</dt>
      <dd className="insp-rating">
        {children}
        <Tip label={tip} align="end">
          <time dateTime={day}>{day}</time>
        </Tip>
      </dd>
    </>
  );
}

/** 纸底收起来的文件信息：行上写文件名，展开后写全名、尺寸、日期和来源网址。没有的不写。 */
export function FileInfo({
  name,
  width,
  height,
  date: [dateLabel, moment],
  links,
}: {
  name?: string;
  width?: number;
  height?: number;
  /** 日期叫什么，和写全的时刻。 */
  date: [label: string, moment: string];
  links: readonly string[];
}) {
  const { t } = useTranslation("inspector");
  return (
    <Disclosure
      className="insp-file-info"
      label={
        <>
          {t("file.info")}
          {name && <span className="insp-file-brief">{name}</span>}
        </>
      }
    >
      <dl className="insp-facts">
        {name && (
          <>
            <dt>{t("file.name")}</dt>
            <dd className="insp-file-original">{name}</dd>
          </>
        )}
        {width && height ? (
          <>
            <dt>{t("file.size")}</dt>
            <dd>
              {width} × {height}
            </dd>
          </>
        ) : null}
        <dt>{dateLabel}</dt>
        <dd>{moment}</dd>
        {links.length > 0 && (
          <>
            <dt>{t("links.title")}</dt>
            <dd>
              <ul className="insp-links" aria-label={t("links.label")}>
                {links.map((url) => (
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
  );
}
