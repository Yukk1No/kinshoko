import { ImageOff } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";

const BROKEN_ICON = <ImageOff size={20} strokeWidth={1.75} trigger="none" aria-hidden="true" />;

/**
 * 订阅墙卡片与托盘页里的预览图；读不出来时盖上图标与“无法显示图片”。`failed` 由卡片拿着：
 * 同一句话还要写进卡片选项的读屏补充说明（`aria-description`）。
 */
export function PixivPreview({
  src,
  lazy = false,
  failed,
  onFailed,
}: {
  src: string;
  lazy?: boolean;
  failed: boolean;
  onFailed: (failed: boolean) => void;
}) {
  const { t } = useTranslation("wall");
  return (
    <>
      <img
        src={src}
        alt=""
        loading={lazy ? "lazy" : undefined}
        decoding="async"
        draggable={false}
        onLoad={() => onFailed(false)}
        onError={() => onFailed(true)}
      />
      {failed && (
        <div className="pw-card-error" aria-hidden="true">
          {BROKEN_ICON}
          <span className="k-description">{t("card.loadFailed")}</span>
        </div>
      )}
    </>
  );
}
