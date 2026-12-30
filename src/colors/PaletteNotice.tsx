import { useTranslation } from "react-i18next";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import { errorText } from "../ipc/commandError";

/**
 * 旧图的颜色还没算完：写着还差几张，不催也不自己重排。后台算着的时候墙和张数都停在原来那一批，
 * 点了更新才换成新的。
 */
export function PaletteNotice({
  missing,
  fill,
  onRefresh,
}: {
  missing: number;
  fill: PaletteFillStatus | null;
  onRefresh: () => void;
}) {
  const { t } = useTranslation("colors");
  const { state, remaining, failed } = fill ?? { state: "idle" as const, remaining: missing, failed: 0 };
  const ready = Math.max(0, missing - failed);
  // 剩下的都读不出颜色：再更新也还是这些。
  if (missing === 0 || (state === "completed" && ready === 0)) return null;
  return (
    <div className="palette-notice" role="status">
      <span className="k-description">
        {state === "failed"
          ? t("palettes.stopped", { error: errorText(fill?.error) })
          : state === "completed"
            ? t("palettes.ready", { count: ready })
            : t("palettes.pending", { count: state === "running" ? Math.min(missing, remaining) || missing : missing })}
      </span>
      <button type="button" className="k-btn is-quiet is-sm" onClick={onRefresh}>
        {t("palettes.refresh")}
      </button>
    </div>
  );
}
