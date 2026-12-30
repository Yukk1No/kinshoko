import { Palette } from "kubai-icons-react/line";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTaggingFeedback } from "../tagging/TaggingFeedbackProvider";
import { Tip } from "../ui/Tip";
import { useLeaving } from "../ui/useLeaving";
import { OnePan, Pans } from "./Pans";

/** 点了却没让打开时，说明自己显示这么久。 */
const SAY = 3200;

/** 说明越过顶栏下沿再放，不骑在那条线上。 */
const CLEAR = 15;

/**
 * 顶栏的“按颜色找”。`held` 不是 null 时一大批图还没算完颜色：按钮变淡、打不开，角上挂着正在上的那一格颜料，
 * 悬停、聚焦或点它都写明什么时候能用、还剩几张，和右下角画的是同一只水彩盘。用 `aria-disabled`，键盘和指针仍能走到它。
 */
export function ColorEntry({
  className,
  open,
  held,
  refused,
  hidden = false,
  onOpen,
}: {
  className: string;
  open: boolean;
  held: number | null;
  /** 没让打开过几次，变了就把原因显示出来。顶栏上的颜色块也从这里说明。 */
  refused: number;
  /** 这一颗现在没露出来（窄窗口里顶栏另有一颗），不由它说明。 */
  hidden?: boolean;
  onOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation(["colors", "tagging"]);
  const [tip, setTip] = useState(false);
  /** 点出来的说明还在：指针移开也留着，看得完。 */
  const [said, setSaid] = useState(false);
  const off = held !== null && !open;
  /** 能打开了：角上那一格和说明照最后的样子退场，不先换成别的字。 */
  const badge = useLeaving(off);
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
  const colors = useTaggingFeedback()?.colors;
  const last = useRef({ share: 0, held: 0 });
  if (off) last.current = { share: colors?.state === "running" ? colors.share : 0, held };
  const { share } = last.current;
  const left = t("palettes.left", { count: last.current.held });
  return (
    <Tip
      label={
        badge.mounted ? (
          <div className="held-note">
            {t("palettes.held")}
            <div>
              <Pans share={share} />
              {left}
            </div>
          </div>
        ) : (
          t("title")
        )
      }
      open={(tip || said) && !hidden}
      onOpenChange={setTip}
      closeOnClick={!off}
      offset={badge.mounted ? CLEAR : undefined}
    >
      <button
        type="button"
        className={className}
        aria-label={t("title")}
        aria-description={off ? t("tagging:activity.parts", { first: t("palettes.held"), second: left }) : undefined}
        aria-disabled={off || undefined}
        aria-expanded={open}
        // 点了打不开时不拿走焦点：查找框一亮，看着就像打开了。键盘仍能走到它。
        onMouseDown={off ? (e) => e.preventDefault() : undefined}
        onClick={() => onOpen(!open)}
        data-kubai-trigger
      >
        <Palette size={16} strokeWidth={1.75} trigger={off ? "none" : "parent"} aria-hidden="true" />
        {badge.mounted && (
          <span className="color-btn-pan" data-leaving={badge.leaving || undefined}>
            <OnePan share={share} />
          </span>
        )}
      </button>
    </Tip>
  );
}
