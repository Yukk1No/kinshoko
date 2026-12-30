import { InboxArrowDown, PlusSmall } from "kubai-icons-react/line";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../../../src/ui/Tip";

export const VARIANTS = ["a", "b", "c", "d"] as const;
type Variant = (typeof VARIANTS)[number];
const params = new URLSearchParams(location.search);

const variantOf = (userId: string): Variant =>
  params.has("compare") ? VARIANTS[Number(userId[0]) - 1] : ((params.get("v") ?? "a") as Variant);

/** C 的图标：已订阅卡片上的“图库”书架，抽掉右边斜靠的那本，空位里写一个加号。前两本的轮廓取自 Kubai `Library`。 */
function ShelfSlot({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 5C3 4.321 3 3.732 3.366 3.366C3.732 3 4.321 3 5 3C5.679 3 6.268 3 6.634 3.366C7 3.732 7 4.321 7 5L7 21L5.25 21C4.321 21 3.732 21 3.366 20.634C3 20.268 3 19.679 3 18.75Z" />
      <path d="M7 7L9.75 7C10.679 7 11.268 7 11.634 7.366C12 7.732 12 8.321 12 9.25L12 18.75C12 19.679 12 20.268 11.634 20.634C11.268 21 10.679 21 9.75 21L7 21Z" />
      <path className="sub-slot-plus" d="M18.5 10.5V17.5M15 14H22" />
    </svg>
  );
}

/** 顶替正式卡片里的“订阅”（vite.config.ts 换进来）。方案 A 与正式程序的写法一字不差。 */
export function SubscribeButton({
  row,
  busy,
  onSubscribe,
}: {
  row: { userId: string; name: string };
  busy: boolean;
  onSubscribe: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const variant = variantOf(row.userId);
  const label = t("browse.subscribe");
  const props = {
    type: "button" as const,
    disabled: busy,
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      onSubscribe();
    },
  };
  if (variant === "a")
    return (
      <button {...props} className="k-btn is-sm pw-dir-subscribe">
        {label}
      </button>
    );
  const icon = { ...props, "aria-label": `${label} ${row.name}`, "data-kubai-trigger": true };
  if (variant === "d")
    return (
      <span className="sub-unfold">
        <button {...icon}>
          <PlusSmall size={14} strokeWidth={2} trigger="parent" />
          <span className="sub-unfold-text">
            <span>{label}</span>
          </span>
        </button>
      </span>
    );
  return (
    <Tip label={label}>
      {variant === "b" ? (
        <button {...icon} className="k-btn is-sm sub-tray">
          <InboxArrowDown size={16} strokeWidth={1.75} trigger="parent" />
        </button>
      ) : (
        <button {...icon} className="k-icon-btn sub-shelf">
          <ShelfSlot size={18} />
        </button>
      )}
    </Tip>
  );
}
