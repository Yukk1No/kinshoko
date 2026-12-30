import { useTranslation } from "react-i18next";
import { EmptyState } from "../ui/EmptyState";
import { type ColorSearch, NO_COLORS } from "./colorSearch";
import { Dab } from "./Dab";

/** 按颜色一张也没找到：把在找的几笔摆出来，下一步是放宽，或不按颜色找。 */
export function ColorEmpty({ search, onChange }: { search: ColorSearch; onChange: (next: ColorSearch) => void }) {
  const { t } = useTranslation("colors");
  return (
    <EmptyState
      size="page"
      className="no-colors"
      icon={
        <span className="color-none">
          {search.list.map(({ hex }) => (
            <Dab key={hex} hex={hex} width={34} height={20} />
          ))}
        </span>
      }
      title={search.list.length > 1 ? t("nothing.several") : t("nothing.one")}
      actions={
        <>
          {search.tolerance !== "broad" && (
            <button type="button" className="k-btn" onClick={() => onChange({ ...search, tolerance: "broad" })}>
              <span className="k-label">{t("nothing.widen")}</span>
            </button>
          )}
          <button
            type="button"
            className="k-btn"
            onClick={() => onChange({ ...NO_COLORS, tolerance: search.tolerance })}
          >
            <span className="k-label">{t("nothing.clear")}</span>
          </button>
        </>
      }
    />
  );
}
