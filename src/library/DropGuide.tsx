import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Download, FolderOpen } from "kubai-icons-react/line";
import { useUiScale } from "../shell/uiScale";
import { Name } from "../ui/Name";
import { PAD } from "../wall/wallShared";
import { DROP_SLOT_RATIO, dropFolder, useFileDrag, type DropFolder } from "./fileDrag";

/**
 * 从窗口外拖着文件时，松手会放到哪里（design/ui-system/interaction-flows/external-drop.md）。
 *
 * 正在看普通文件夹时，图片墙压暗，第一格放一叠白纸，写明图库或上级、文件夹与张数；指着侧栏别的文件夹时跟着改。
 * 看的不是普通文件夹，或图片墙被查看器盖着（`covered`）时，用窗口中间的提示卡。
 */
export function DropGuide({
  covered,
  cellWidth,
}: {
  covered: boolean;
  /** 图片墙第一格的宽度；还没排过版时为空。 */
  cellWidth: () => number | null;
}) {
  const { t } = useTranslation("importing");
  const drag = useFileDrag();
  if (!drag || drag.refused) return null;
  const folder = dropFolder(drag);
  if (drag.viewed && folder && !covered) {
    return <DropSlot folder={folder} count={drag.count} cellWidth={cellWidth} />;
  }
  const target = folder?.path.at(-1) ?? drag.library;
  return createPortal(
    <div className="k-drop-hint" aria-live="polite">
      <span className="k-drop-hint-card" role="img" aria-label={target ? t("drop.into", { target }) : t("drop.choose")}>
        <Download size={16} strokeWidth={1.75} aria-hidden="true" trigger="none" />
        {target && <Name>{target}</Name>}
      </span>
    </div>,
    document.body,
  );
}

function DropSlot({
  folder,
  count,
  cellWidth,
}: {
  folder: DropFolder;
  count?: number;
  cellWidth: () => number | null;
}) {
  const { t } = useTranslation("importing");
  const uiScale = useUiScale();
  const [width, setWidth] = useState<number | null>(null);
  // 墙在拖动期间不改列宽，出现时量一次就够；在画出来之前量好，不会先画错一帧。
  // biome-ignore lint/correctness/useExhaustiveDependencies: cellWidth 每次渲染都是新函数，只读 ref；只在出现和界面缩放变了时量
  useLayoutEffect(() => setWidth(cellWidth()), [uiScale]);
  const pad = PAD / uiScale;
  const target = folder.path.at(-1) ?? folder.library;
  const above = folder.path.length > 1 ? folder.path.slice(0, -1).join(" / ") : folder.library;
  return (
    <div className="wall-drop" aria-live="polite">
      {width !== null && (
        <div
          className="wall-drop-slot"
          role="img"
          aria-label={count === undefined ? t("drop.into", { target }) : t("drop.intoCount", { target, count })}
          style={{
            left: pad,
            top: pad,
            width,
            height: width * DROP_SLOT_RATIO,
            maxHeight: `calc(100% - ${pad * 2}px)`,
          }}
        >
          <i className="wall-drop-sheet" />
          <i className="wall-drop-sheet" />
          <i className="wall-drop-sheet" />
          <div className="wall-drop-cover">
            <span className="wall-drop-icon">
              <FolderOpen size={24} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            </span>
            <Name className="k-description">{above}</Name>
            <Name className="k-title wall-drop-name">{target}</Name>
            {count !== undefined && <span className="wall-drop-count">{t("drop.count", { count })}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
