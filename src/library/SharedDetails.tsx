import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { SelectionOverview } from "../bindings/SelectionOverview";
import { formatNumber } from "../i18n/format";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { passing } from "./FolderDirectory";
import { InspectorTray } from "../shell/InspectorDetails";
import { workspaceSidebarKey, workspaceSidebarMirror } from "../state/library";
import { thumbnailTier } from "../wall/thumbnailTier";
import { SharedRatingSelect } from "./RatingSelect";
import { folderPath } from "./WorkspacePaneRows";

/** 一排里最多放几张；更多的写成“+N”。 */
export const STRIP = 5;
const STRIP_WIDTH = 120;

export const stripAddress = (libraryId: string, imageId: string) =>
  `${libraryId}/${imageId}/${thumbnailTier(STRIP_WIDTH * window.devicePixelRatio)}`;

/** 选中几张、几件时的名字一栏：上面并排放图（`children`），下面是写着数目的标题。`note` 是标题下的一句说明。 */
export function ManyTitle({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  return (
    <div className="insp-many">
      {children}
      <h2 className="insp-headline">{title}</h2>
      {note && <p className="k-description is-body">{note}</p>}
    </div>
  );
}

/** 选中几张与全选时的标题：写有几张。 */
export function ManyHeading({ count, ...rest }: { count: number; note?: string; children?: ReactNode }) {
  const { t } = useTranslation("inspector");
  return <ManyTitle title={t("shared.title", { count })} {...rest} />;
}

/**
 * 选中的几张、几件或几页并排放着，最多 5 张，多出来的在最后一张上写“+N”。`srcOf` 给出一张的小图地址，没有就只留底色。
 * `crossOrigin` 只给图库的缩略图；订阅作品的小图只显示、不读像素，读法同墙上的卡片。
 */
export function ImageStrip<T>({
  items,
  total = items.length,
  keyOf,
  srcOf,
  crossOrigin,
}: {
  items: readonly T[];
  total?: number;
  keyOf: (item: T) => string;
  srcOf: (item: T) => string | null;
  crossOrigin?: "anonymous";
}) {
  const more = total - STRIP;
  return (
    <div className="insp-strip" aria-hidden="true">
      {items.slice(0, STRIP).map((item, i) => {
        const src = srcOf(item);
        return (
          <span key={keyOf(item)} data-more={i === STRIP - 1 && more > 0 ? `+${formatNumber(more)}` : undefined}>
            {src && <img src={src} alt="" crossOrigin={crossOrigin} draggable={false} />}
          </span>
        );
      })}
    </div>
  );
}

/** 选中的几张并排放着，下面写有几张。安全模式挡住时只留位置，不放图。 */
export function SelectionStrip({ libraryId, ids, sealed }: { libraryId: string; ids: string[]; sealed: boolean }) {
  return (
    <ManyHeading count={ids.length}>
      <ImageStrip
        items={sealed ? [] : ids}
        keyOf={(id) => id}
        srcOf={(id) => thumbnailUrl(stripAddress(libraryId, id))}
        crossOrigin="anonymous"
      />
    </ManyHeading>
  );
}

/** 选中几张时的文件夹和分级。文件夹写着有几张；分级选一档就给每张都设成它。 */
export function SharedFacts({
  libraryId,
  overview,
  total,
  safeMode,
  edit,
  onError,
}: {
  libraryId: string;
  overview: SelectionOverview;
  total: number;
  safeMode: boolean;
  edit: (edits: ImageEdit[]) => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("inspector");
  // 文件夹的名字只在侧栏的树里；读不到时这一行不出现，并说明原因。
  const sidebar = useBackendMirror(
    workspaceSidebarMirror,
    workspaceSidebarKey(libraryId, safeMode),
    overview.folders.length > 0,
  );
  useMirrorErrorReport(sidebar.error, onError, passing);
  const folders = overview.folders.flatMap(({ folderId, count }) => {
    const path = sidebar.value && folderPath(sidebar.value.folders, folderId);
    return path ? [{ folderId, count, path: path.join(" / ") }] : [];
  });
  return (
    <InspectorTray>
      {folders.length > 0 && (
        <>
          <dt>{t("folders.title")}</dt>
          <dd>
            <ul className="insp-dirs" aria-label={t("folders.label")}>
              {folders.map(({ folderId, count, path }) => (
                <li key={folderId} className="insp-dir">
                  {path}
                  {count < total && (
                    <span className="insp-count">
                      {" "}
                      {count}/{total}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </dd>
        </>
      )}
      <dt>{t("rating.title")}</dt>
      <dd>
        <SharedRatingSelect ratings={overview.ratings} total={total} edit={edit} />
      </dd>
    </InspectorTray>
  );
}
