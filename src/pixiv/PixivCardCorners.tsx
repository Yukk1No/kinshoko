import { Library, LoaderCircle } from "kubai-icons-react/line";
import type { TFunction } from "i18next";
import type { MouseEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";
import type { WorkReceipt, WorkState } from "./workState";

// 订阅墙卡片角上的东西（#955）：左下的图库标记，与右下动作条里的按钮（心形、收图箭头、托盘页的“只收这一页”）。

/** 悬停在图库标记上时写的：收进了哪些图库（名字），已从列表移除的只说有几个。 */
export function collectedWhere(t: TFunction<"subscriptions">, receipt: WorkReceipt | undefined): string {
  const names = receipt?.names ?? [];
  const removed = receipt?.removed ?? 0;
  const libraries = names.join(t("browse.libraryJoin"));
  if (names.length && removed) return t("browse.collectedInMore", { libraries, count: removed });
  if (names.length) return t("browse.collectedIn", { libraries });
  if (removed) return t("browse.collectedRemoved", { count: removed });
  return t("browse.collectedInLibrary");
}

/** 详情面板“所在图库”一行：同上，不带“已收进”。没有可写的时为空。 */
export function collectedPlaces(t: TFunction<"subscriptions">, receipt: WorkReceipt | undefined): string | null {
  const names = receipt?.names ?? [];
  const removed = receipt?.removed ?? 0;
  const libraries = names.join(t("browse.libraryJoin"));
  if (names.length && removed) return t("browse.placesInMore", { libraries, count: removed });
  if (names.length) return t("browse.placesIn", { libraries });
  if (removed) return t("browse.placesRemoved", { count: removed });
  return null;
}

/** 页数按字数分三档，窄卡片上先收长的（card-marks.css）：1/3、12/48、120/200。 */
const charsOf = (pages: string) => (pages.length > 5 ? "long" : pages.length > 3 ? "mid" : undefined);

/**
 * 左下的图库标记：正在收时写“正在收”；收齐了只有图库图标，收了几页时后面写“已收页/总页”，旧版多页记录只知道收过时
 * 也不带页数。悬停时写收进了哪些图库。标记在卡片（选项）里面，不能聚焦；读屏从卡片的名字与详情面板读状态。
 */
export function CollectedBadge({
  busy,
  state,
  receipt,
}: {
  busy: boolean;
  state: Pick<WorkState, "collectedPages" | "pages" | "allCollected" | "unverified">;
  receipt: WorkReceipt | undefined;
}) {
  const { t } = useTranslation("subscriptions");
  if (busy)
    return (
      <span className="k-mark pw-collected is-busy">
        <LoaderCircle size={12} strokeWidth={2} trigger="none" className="k-spinner" aria-hidden="true" />
        <span className="k-mark-text">{t("browse.collecting")}</span>
      </span>
    );
  const icon = <Library size={12} strokeWidth={2} trigger="none" aria-hidden="true" />;
  if (state.allCollected || state.unverified) {
    return (
      <Tip label={collectedWhere(t, receipt)} side="top">
        <span
          className={`k-mark pw-collected${state.allCollected ? " is-all" : ""}`}
          role="img"
          aria-label={t("browse.collected")}
        >
          {icon}
        </span>
      </Tip>
    );
  }
  if (state.collectedPages <= 0) return null;
  const pages = `${state.collectedPages}/${state.pages}`;
  return (
    <Tip label={collectedWhere(t, receipt)} side="top">
      <span className="k-mark pw-collected is-pages" data-chars={charsOf(pages)}>
        {icon}
        <span className="k-mark-text">{pages}</span>
      </span>
    </Tip>
  );
}

/** 右下的动作条：最常用的贴着角，别的往左排。底板也算这一格的东西，点到按钮之间的缝不会清掉选择。 */
export function ActionBar({ control, children }: { control: string | undefined; children: ReactNode }) {
  return (
    <div className="k-mark-bar" data-wall-control={control}>
      {children}
    </div>
  );
}

/** 动作条里的按钮，只给指针用，不进 Tab 顺序；键盘走右键菜单与详情面板。 */
export function CornerButton({
  className,
  control,
  tip,
  label,
  disabled = false,
  onClick,
  children,
}: {
  className: string;
  /** 这一格的 id（`data-wall-control`）：点它不算点到墙的空白处，也不关托盘。 */
  control: string | undefined;
  tip: string;
  label: string;
  disabled?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Tip label={tip} side="top" focus={false}>
      <button
        type="button"
        className={`k-mark-act ${className}`}
        data-kubai-trigger
        data-wall-control={control}
        tabIndex={-1}
        aria-label={label}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {children}
      </button>
    </Tip>
  );
}

/** 按钮所在标记层前面的那张卡片：收好的图从它飞出去。 */
export function cardOf(button: Element): Element | null {
  return button.closest(".k-marks")?.previousElementSibling ?? null;
}
