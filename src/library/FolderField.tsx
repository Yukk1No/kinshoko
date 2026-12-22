import { useId, type Ref } from "react";
import { FolderOpen } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";

/**
 * 选一个文件夹的字段：路径槽里写选好的位置（悬停有全文），右端是“选择…”或“更换…”。
 * 新建图库、导入图库文件、移动图库、从备份文件恢复都用它。`path` 是要给画师看的路径，还没选时为 `null`。
 */
export function FolderField({
  label,
  path,
  disabled,
  chooserRef,
  onChoose,
}: {
  label: string;
  path: string | null;
  disabled?: boolean;
  /** 选择按钮：调用方要把焦点交给它时用。 */
  chooserRef?: Ref<HTMLButtonElement>;
  onChoose: () => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "create" });
  const labelId = useId();
  return (
    <div className="k-field" role="group" aria-labelledby={labelId}>
      <span className="k-section-label" id={labelId}>
        {label}
      </span>
      <div className={`create-library-path${path ? " is-set" : ""}`}>
        <FolderOpen size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />
        <Tip label={path} align="start">
          <span className="create-library-path-text">{path ?? t("notChosen")}</span>
        </Tip>
        <button
          ref={chooserRef}
          type="button"
          className="k-btn is-sm is-quiet"
          disabled={disabled}
          onClick={onChoose}
          aria-label={path ? t("changeLocation") : t("chooseLocation")}
        >
          <span className="k-label">{path ? t("change") : t("choose")}</span>
        </button>
      </div>
    </div>
  );
}
