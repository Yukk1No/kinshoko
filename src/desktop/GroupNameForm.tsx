import { XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../keymap/escape";
import { Tip } from "../ui/Tip";

/**
 * 参考组卡片里的改名（设计系统 TextField“配按钮”）：上方一行字段名与关闭按钮，下面输入框与“保存”
 * 并排，同高 32、间距 8。Enter 保存，Esc 或关闭按钮取消。
 */
export function GroupNameForm({
  title,
  label,
  value,
  onChange,
  onSubmit,
  onCancel,
  busy = false,
  allowEmpty = false,
}: {
  title: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  /** 正在保存：输入框与按钮都不能用。 */
  busy?: boolean;
  /** 名称可以留空（桌面上的参考组改名：留空回到写新建时间，#588）。 */
  allowEmpty?: boolean;
}) {
  const { t } = useTranslation("desktop", { keyPrefix: "nameForm" });
  const filled = allowEmpty || value.trim() !== "";
  return (
    <form
      className="group-name-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (filled && !busy) onSubmit();
      }}
      onKeyDown={(e) => {
        if (!busy && escapeKey(e)) onCancel();
      }}
    >
      <div className="group-name-head">
        <span className="k-section-label">{title}</span>
        <Tip label={t("cancel")} keys="Esc">
          <button
            type="button"
            className="k-icon-btn is-sm"
            aria-label={t("cancel")}
            data-kubai-trigger
            disabled={busy}
            onClick={onCancel}
          >
            <XSmall size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      </div>
      <div className="k-field-row">
        <input
          className="k-input"
          aria-label={label}
          autoFocus
          disabled={busy}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button type="submit" className="k-btn" disabled={!filled || busy}>
          <span className="k-label">{t("save")}</span>
        </button>
      </div>
    </form>
  );
}
