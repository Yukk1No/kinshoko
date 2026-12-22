import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FileImage, FolderOpen } from "kubai-icons-react/line";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { ImportControl } from "../library/ImportMenu";

/**
 * 图片墙空状态那句话后面的下一步：查找没有结果时清除条件；空图库直接给导入入口，
 * 不让新手先去找右上角的导入按钮。其他范围（文件夹、未归类、回收站、智能文件夹）只有那句话。
 */
export function WallEmptyAction({
  repair,
  searching,
  scope,
  smartFolder,
  importControl,
  onClearConditions,
}: {
  repair?: () => void;
  searching: boolean;
  scope: BrowseScope;
  /** 在智能文件夹里：浏览范围是图库的全部，但空着不是图库空着。 */
  smartFolder: boolean;
  importControl: RefObject<ImportControl | null>;
  onClearConditions: () => void;
}) {
  const { t } = useTranslation("workspace");
  const { t: label } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  if (repair)
    return (
      <button type="button" className="k-btn" onClick={repair}>
        <span className="k-label">{label("changeScope")}</span>
      </button>
    );
  if (searching) {
    return (
      <button type="button" className="k-btn" onClick={onClearConditions}>
        <span className="k-label">{t("empty.clearConditions")}</span>
      </button>
    );
  }
  if (scope.kind !== "all" || smartFolder) return null;
  return (
    <>
      <button
        type="button"
        className="k-btn is-primary"
        onClick={() => importControl.current?.files()}
        data-kubai-trigger
      >
        <FileImage size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        <span className="k-label">{t("empty.importFiles")}</span>
      </button>
      <button type="button" className="k-btn" onClick={() => importControl.current?.folder()} data-kubai-trigger>
        <FolderOpen size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        <span className="k-label">{t("empty.importFolder")}</span>
      </button>
    </>
  );
}
