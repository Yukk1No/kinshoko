import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { DeleteImpact } from "../bindings/DeleteImpact";
import type { GroupUsage } from "../bindings/GroupUsage";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { ImageStrip, STRIP, stripAddress } from "./SharedDetails";

type LibraryPreview = {
  libraryId: string;
  imageIds: string[];
  groups: (GroupUsage | DeleteImpact)[];
};

/** Only use IDs from the current visibility-checked preview, never the original selection or wall. */
export function DeletePreview({ libraries, total }: { libraries: LibraryPreview[]; total: number }) {
  const { t } = useTranslation("wall", { keyPrefix: "purge" });
  const sample: { libraryId: string; imageId: string }[] = [];
  const groups = new Map<string, DeleteImpact>();
  for (const { libraryId, imageIds, groups: impacts } of libraries) {
    if (sample.length < STRIP && imageIds.length) sample.push({ libraryId, imageId: imageIds[0] });
    for (const group of impacts) {
      const { groupId, name } = group;
      const count = "count" in group ? group.count : group.imageIds.length;
      groups.set(groupId, { groupId, name, count: (groups.get(groupId)?.count ?? 0) + count });
    }
  }
  // 各库先占一格，再按原顺序补齐。只取展示需要的几张，不改删除清单。
  for (const { libraryId, imageIds } of libraries) {
    if (sample.length === STRIP) break;
    for (const imageId of imageIds.slice(1, 1 + STRIP - sample.length)) sample.push({ libraryId, imageId });
  }
  return (
    <>
      {sample.length > 0 && (
        <ImageStrip
          items={sample}
          total={total}
          keyOf={({ libraryId, imageId }) => `${libraryId}/${imageId}`}
          srcOf={({ libraryId, imageId }) => thumbnailUrl(stripAddress(libraryId, imageId))}
          crossOrigin="anonymous"
        />
      )}
      {groups.size > 0 && (
        <div className="permanent-delete-groups">
          <p className="k-section-label">{t("groupsIntro")}</p>
          <ul className="k-list k-tray" aria-label={t("groupsLabel")}>
            {[...groups.values()].map(({ groupId, name, count }) => (
              <li className="k-list-row" key={groupId}>
                <span className="k-list-text">
                  <span className="k-list-title">{name}</span>
                </span>
                <span className="k-list-meta">{t("groupCount", { count })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function DeleteActions({
  cancelRef,
  busy,
  count,
  cancel,
  confirm,
}: {
  cancelRef: RefObject<HTMLButtonElement | null>;
  busy: boolean;
  count: number | undefined;
  cancel: () => void;
  confirm: () => void;
}) {
  const { t } = useTranslation("wall", { keyPrefix: "purge" });
  return (
    <>
      <span className="k-grow" />
      <button ref={cancelRef} type="button" className="k-btn" disabled={busy} onClick={cancel}>
        <span className="k-label">{t("cancel")}</span>
      </button>
      <button type="button" className="k-btn is-danger" disabled={busy || !count} onClick={confirm}>
        <span className="k-label">{count === undefined ? t("title") : t("confirm", { count })}</span>
      </button>
    </>
  );
}
