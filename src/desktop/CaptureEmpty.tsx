import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Scan } from "kubai-icons-react/line";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { CAPTURE_SHORTCUT_KEY, captureShortcutMirror } from "../state/settings";
import { Keys } from "../ui/Keys";
import { Tip } from "../ui/Tip";

/** 读到设置之前（或读不出来时，报告一次）按默认的截图快捷键写。 */
const DEFAULT_CAPTURE_KEY = "F1";

/**
 * 还没有截图时的截图侧栏（#151，方案 A2）：一幅远山画卷，右上框出一隅，框外蒙一层纸色；
 * 下面是标题、说明、“框选屏幕”主按钮与“按 F1 随时开始”。整块在纸上 1:2 偏上居中，矮窗时空隙收到 0。
 * 画师清掉了截图快捷键时，不写键帽那一行，悬停提示也不带键。悬停或聚焦主按钮时选区亮起强调色。
 */
export function CaptureEmpty({ onStart, onError }: { onStart: () => void; onError: (error: unknown) => void }) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const { value: shortcut, error } = useBackendMirror(captureShortcutMirror, CAPTURE_SHORTCUT_KEY);
  // 读不出设置时报告一次，键帽仍按默认的写。
  useMirrorErrorReport(error, onError);
  const captureKey = shortcut ? shortcut.accelerator : DEFAULT_CAPTURE_KEY;
  const id = useId().replace(/:/g, "");
  const clip = `${id}-clip`;
  const mask = `${id}-mask`;
  return (
    <div className="capture-empty">
      <svg className="capture-empty-art is-a2" viewBox="0 0 148 94" fill="none" aria-hidden="true">
        <defs>
          <clipPath id={clip}>
            <rect x="0.5" y="0.5" width="147" height="93" rx="10" />
          </clipPath>
          {/* 白处蒙纱（框外退进纸里），黑处镂空（框内照旧清楚）。 */}
          <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="148" height="94">
            <rect x="0" y="0" width="148" height="94" fill="white" />
            <rect x="56.5" y="13.5" width="76" height="54" rx="1.5" fill="black" />
          </mask>
        </defs>
        <rect className="a2-frame" x="0.5" y="0.5" width="147" height="93" rx="10" />
        <g clipPath={`url(#${clip})`}>
          <circle className="a2-sun" cx="108" cy="33" r="9" />
          <path className="a2-hill is-far" d="M0 74 L34 44 L62 64 L92 38 L148 76 V94 H0 Z" />
          <path className="a2-hill is-near" d="M0 84 L46 62 L84 82 L116 66 L148 84 V94 H0 Z" />
          <rect className="a2-veil" x="0" y="0" width="148" height="94" mask={`url(#${mask})`} />
        </g>
        <rect className="a2-crop" x="56.5" y="13.5" width="76" height="54" rx="1.5" />
        <g className="a2-handles">
          <rect x="55" y="12" width="3" height="3" rx="1" />
          <rect x="131" y="12" width="3" height="3" rx="1" />
          <rect x="131" y="66" width="3" height="3" rx="1" />
          <rect x="55" y="66" width="3" height="3" rx="1" />
        </g>
      </svg>
      <div className="capture-empty-copy">
        <p className="capture-empty-title">{t("emptyTitle")}</p>
        <p className="k-description capture-empty-desc">{t("emptyHint")}</p>
      </div>
      <div className="capture-empty-action">
        <Tip label={t("startCaptureTip")} keys={captureKey ?? undefined}>
          <button type="button" className="k-btn is-primary capture-empty-btn" data-kubai-trigger onClick={onStart}>
            <Scan size={15} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
            <span className="k-label">{t("startCapture")}</span>
          </button>
        </Tip>
        {captureKey && (
          <p className="k-description capture-empty-shortcut">
            <span>{t("shortcutPrefix")}</span>
            <Keys accelerator={captureKey} />
            <span>{t("shortcutSuffix")}</span>
          </p>
        )}
      </div>
    </div>
  );
}
