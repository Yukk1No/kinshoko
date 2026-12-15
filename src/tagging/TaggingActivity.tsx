import { useState, type ReactNode } from "react";
import {
  CircleAlert,
  Download,
  EyeOff,
  Images,
  MonitorPause,
  Pause,
  Play,
  RotateCw,
  Settings,
} from "kubai-icons-react/line";
import { i18n } from "../i18n";
import { MenuItem, MenuSeparator, PointerMenu } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { useTaggingFeedback, type TaggingSlot } from "./TaggingFeedbackProvider";
import type { TaggingAct, TaggingButtonView } from "./useTaggingProgress";

const GLYPH = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;

/** 点击之后的动作在悬停时的样子（#475）。 */
const ACT_ICON: Record<TaggingAct, ReactNode> = {
  pause: <Pause {...GLYPH} trigger="parent" />,
  resume: <Play {...GLYPH} trigger="parent" />,
  retry: <RotateCw {...GLYPH} trigger="parent" />,
  download: <Download {...GLYPH} trigger="parent" />,
  settings: <Settings {...GLYPH} trigger="parent" />,
};

/** 能暂停的状态：打标、加载、下载、全屏让出与轮次中间的空档。 */
const pausable = (view: TaggingButtonView) =>
  view.act === "pause" || (view.act === "settings" && view.activity === "busy");

/** 闪光星（lucide Sparkles）：进行中两颗小星交替明暗，大星不动（#372）。 */
function TwinkleSparkles({ size }: { size: number }) {
  return (
    <svg
      className="k-tagging-sparkles"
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
      <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
      <path className="k-twinkle-a" d="M20 3v4M22 5h-4" />
      <path className="k-twinkle-b" d="M4 17v2M5 18H3" />
    </svg>
  );
}

/** 进度环：底圈加一段弧；没有进度时只有底圈，进行中时底圈换成强调色慢慢明暗。 */
function Ring({
  className,
  size,
  radius,
  progress,
}: {
  className: string;
  size: number;
  radius: number;
  progress: number | null;
}) {
  const c = size / 2;
  return (
    <svg className={className} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="k-tagging-track" cx={c} cy={c} r={radius} />
      {progress !== null && (
        <circle
          className="k-tagging-arc"
          cx={c}
          cy={c}
          r={radius}
          pathLength={100}
          strokeDasharray={`${Math.round(progress * 1000) / 10} 100`}
        />
      )}
    </svg>
  );
}

/** 当前状态的图标。 */
function stateIcon(view: TaggingButtonView): ReactNode {
  const trigger = view.morph ? "parent" : "none";
  if (view.activity === "unfinished") return <CircleAlert {...GLYPH} trigger={trigger} />;
  switch (view.status.state) {
    case "needsDownload":
      return <Download {...GLYPH} trigger={trigger} />;
    case "failed":
    case "noDevice":
      return <CircleAlert {...GLYPH} trigger={trigger} />;
    case "paused":
      return <Pause {...GLYPH} trigger={trigger} />;
    case "yieldedToFullScreen":
      return <MonitorPause {...GLYPH} trigger={trigger} />;
    default:
      return <TwinkleSparkles size={16} />;
  }
}

/**
 * 自动标签的圆钮（#144、#372、#175）：跟着正在看的那一页，图片页在缩放滑块左边，订阅页与图片大小排成一组，
 * 没有图库或没登录的空页单独一个。外圈是进度环：下载看字节，打标看这一轮；总量未知时整圈慢慢明暗。
 * 状态、外圈与动作都来自主窗口唯一的 TaggingFeedbackProvider，这里只画和转交点击。
 *
 * 点击直接操作：打标中暂停（一键让出显卡）、轮次中间的空档打开设置 › 自动标签、暂停时继续、有图没有完成时重试、
 * 需要下载时下载，出错与不可用打开设置。悬停时图标变成点击后的动作。右键是暂停、查看这些图、忽略与自动标签设置。
 * 不是现在那一页的圆钮留在原处但不能操作（`inert`），通知定位也不归它。
 */
export function TaggingActivity({
  slot,
  collapsed = false,
}: {
  /** 挂在哪一页；不给时总算现在那一页。 */
  slot?: TaggingSlot;
  /** 多选悬浮栏出现、右下角收成一个圆形按钮时（#180）：换成按钮右上角的小圆点，状态仍看得到。 */
  collapsed?: boolean;
}) {
  const feedback = useTaggingFeedback(slot);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const view = feedback?.view ?? null;
  if (!feedback || !view) return null;
  const { label, text, activity, ring } = view;
  const pending = (ring.pending && activity === "busy") || undefined;
  const away = !feedback.active || undefined;
  if (collapsed) {
    // 小圆点只表示进行中的进度；要画师处理的状态由 WallFloats 另放一个完整的圆钮。
    if (view.needsAction) return null;
    return (
      <Tip label={text} side="top">
        <span
          className="k-tagging-dot"
          data-activity={activity}
          data-pending={pending}
          role="img"
          aria-label={i18n.t("tagging:label", { text })}
          aria-hidden={away}
          inert={away}
        >
          <Ring className="k-tagging-mini" size={12} radius={4.5} progress={ring.arc} />
        </span>
      </Tip>
    );
  }
  const name =
    view.act === "settings" ? i18n.t("tagging:openSettings", { text }) : i18n.t(`tagging:act.${view.act}`, { text });
  return (
    <>
      <Tip
        side="top"
        label={
          <>
            {label[0]}
            {label[1] && <span className="k-tip-note">{label[1]}</span>}
          </>
        }
      >
        <button
          type="button"
          className="k-tagging-activity"
          data-activity={activity}
          data-pending={pending}
          data-kubai-trigger
          aria-label={name}
          aria-hidden={away}
          inert={away}
          onClick={() => feedback.run(view.act)}
          onContextMenu={(e) => {
            e.preventDefault();
            // 键盘打开的右键菜单没有指针位置：贴着图标左上角。
            const box = e.currentTarget.getBoundingClientRect();
            setMenu(e.clientX === 0 && e.clientY === 0 ? { x: box.left, y: box.top } : { x: e.clientX, y: e.clientY });
          }}
        >
          <Ring className="k-tagging-ring" size={40} radius={18} progress={ring.arc} />
          <span className="k-tagging-glyph" data-morph={view.morph || undefined}>
            <span className="k-tagging-now">{stateIcon(view)}</span>
            {view.morph && <span className="k-tagging-next">{ACT_ICON[view.act]}</span>}
          </span>
        </button>
      </Tip>
      {menu && (
        <PointerMenu point={menu} label={i18n.t("tagging:menu.label")} onClose={() => setMenu(null)}>
          {pausable(view) && (
            <>
              <MenuItem icon={ACT_ICON.pause} onClick={() => feedback.run("pause")}>
                {i18n.t("tagging:menu.pause")}
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          {view.unfinished && (
            <>
              {feedback.showUnfinished && (
                <MenuItem icon={<Images {...GLYPH} trigger="parent" />} onClick={() => feedback.showUnfinished?.()}>
                  {i18n.t("tagging:menu.show")}
                </MenuItem>
              )}
              <MenuItem icon={<EyeOff {...GLYPH} trigger="parent" />} onClick={feedback.ignoreUnfinished}>
                {i18n.t("tagging:menu.ignore")}
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuItem icon={ACT_ICON.settings} onClick={feedback.openSettings}>
            {i18n.t("tagging:menu.settings")}
          </MenuItem>
        </PointerMenu>
      )}
    </>
  );
}
