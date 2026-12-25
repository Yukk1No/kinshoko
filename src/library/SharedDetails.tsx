import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { SelectionOverview } from "../bindings/SelectionOverview";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { passing } from "./FolderDirectory";
import { InspectorTray } from "../shell/InspectorDetails";
import { workspaceSidebarKey, workspaceSidebarMirror } from "../state/library";
import { thumbnailTier } from "../wall/thumbnailTier";
import { SharedRatingSelect } from "./RatingSelect";
import { folderPath } from "./WorkspacePaneRows";

/** 一排里最多放几张；更多的写成“+N”。 */
const STRIP = 5;
const STRIP_WIDTH = 120;

export const stripAddress = (libraryId: string, imageId: string) =>
  `${libraryId}/${imageId}/${thumbnailTier(STRIP_WIDTH * window.devicePixelRatio)}`;

/** 选中几张与全选时的标题：写有几张。`note` 是标题下的一句说明。 */
export function ManyHeading({ count, note, children }: { count: number; note?: string; children?: ReactNode }) {
  const { t } = useTranslation("inspector");
  return (
    <div className="insp-many">
      {children}
      <h2 className="insp-headline">{t("shared.title", { count })}</h2>
      {note && <p className="k-description is-body">{note}</p>}
    </div>
  );
}

/** 选中的几张并排放着，下面写有几张。 */
export function SelectionStrip({ libraryId, ids, sealed }: { libraryId: string; ids: string[]; sealed: boolean }) {
  const more = ids.length - STRIP;
  return (
    <ManyHeading count={ids.length}>
      <div className="insp-strip" aria-hidden="true">
        {!sealed &&
          ids.slice(0, STRIP).map((id, i) => (
            <span key={id} data-more={i === STRIP - 1 && more > 0 ? `+${more}` : undefined}>
              <img src={thumbnailUrl(stripAddress(libraryId, id))} alt="" crossOrigin="anonymous" draggable={false} />
            </span>
          ))}
      </div>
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
