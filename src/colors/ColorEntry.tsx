import { Palette } from "kubai-icons-react/line";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";

/** 点了却没让打开时，说明自己显示这么久。 */
const SAY = 3200;

/**
 * 顶栏的“按颜色找”。`held` 不是 null 时一大批图还没算完颜色：按钮变淡、打不开，悬停、聚焦或点它都写明原因。
 * 用 `aria-disabled`，键盘和指针仍能走到它。
 */
export function ColorEntry({
  className,
  open,
  held,
  refused,
  onOpen,
}: {
  className: string;
  open: boolean;
  held: number | null;
  /** 没让打开过几次，变了就把原因显示出来。顶栏上的颜色块也从这里说明。 */
  refused: number;
  onOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation("colors");
  const [tip, setTip] = useState(false);
  /** 点出来的说明还在：指针移开也留着，看得完。 */
  const [said, setSaid] = useState(false);
  const off = held !== null && !open;
  const answered = useRef(refused);
  useEffect(() => {
    if (answered.current === refused) return;
    answered.current = refused;
    setSaid(true);
    const timer = window.setTimeout(() => setSaid(false), SAY);
    return () => window.clearTimeout(timer);
  }, [refused]);
  // 能打开了：原因不再成立，收起。
  useEffect(() => {
    if (off) return;
    setTip(false);
    setSaid(false);
  }, [off]);
  const reason = off ? t("palettes.held", { count: held }) : undefined;
  return (
    <Tip
      label={
        reason ? (
          <>
            {reason}
            <div className="k-tip-more">{t("palettes.where")}</div>
          </>
        ) : (
          t("title")
        )
      }
      open={tip || said}
      onOpenChange={setTip}
      closeOnClick={!off}
    >
      <button
        type="button"
        className={className}
        aria-label={t("title")}
        aria-description={reason}
        aria-disabled={off || undefined}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
        data-kubai-trigger
      >
        <Palette size={16} strokeWidth={1.75} trigger={off ? "none" : "parent"} aria-hidden="true" />
      </button>
    </Tip>
  );
}
