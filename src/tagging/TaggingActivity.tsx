import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  CircleAlert,
  Download,
  EyeOff,
  Images,
  MonitorPause,
  Palette,
  Pause,
  Play,
  RotateCw,
  Settings,
  Sparkles,
} from "kubai-icons-react/line";
import { i18n } from "../i18n";
import { MenuItem, MenuSeparator, PointerMenu } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { animateSafe, tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { useLeaving } from "../ui/useLeaving";
import type { ColorProgress } from "./useColorProgress";
import { useTaggingFeedback, type TaggingSlot } from "./TaggingFeedbackProvider";
import { taggingBrief, type TaggingAct, type TaggingButtonView } from "./useTaggingProgress";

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

/** 进度环：底圈加一段弧；没有进度时只有底圈，进行中时底圈换成强调色慢慢明暗；弧停着等比例时由弧自己明暗。 */
function Ring({
  className,
  size,
  radius,
  progress,
  colors = null,
}: {
  className: string;
  size: number;
  radius: number;
  progress: number | null;
  /** 里面再套一圈：整理颜色走了几成。 */
  colors?: number | null;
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
      {colors !== null && <ColorArc c={c} r={radius - 4} share={colors} />}
    </svg>
  );
}

/** 整理颜色的一圈：和色谱上选中的那道墨同色，不和打标的强调色混在一起。 */
function ColorArc({ c, r, share }: { c: number; r: number; share: number }) {
  return (
    <>
      <circle className="k-tagging-track" cx={c} cy={c} r={r} />
      <circle
        className="k-tagging-arc is-color"
        cx={c}
        cy={c}
        r={r}
        pathLength={100}
        strokeDasharray={`${Math.round(share * 1000) / 10} 100`}
      />
    </>
  );
}

/** 当前状态的图标。打标与加载时是设置里“自动标签”那枚星，小星明暗由样式给（wall-floats.css）。 */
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
      return <Sparkles {...GLYPH} trigger="none" />;
  }
}

const shareOf = (colors: ColorProgress | null) =>
  colors === null ? null : colors.state === "running" ? colors.share : 1;
const colorsText = (colors: ColorProgress) =>
  colors.state === "running"
    ? i18n.t("tagging:activity.parts", {
        first: i18n.t("colors:palettes.working"),
        second: i18n.t("colors:palettes.left", { count: colors.left }),
      })
    : i18n.t("colors:palettes.done");

/**
 * 右下角的后台进度：自动标签与整理颜色共用这一处，不各放一个。
 *
 * - 只有自动标签时是圆钮（见 TaggingButton）。
 * - 只在整理颜色时，同一个位置是写着“正在整理颜色 剩 435 张”的胶囊；补完写一下“颜色已整理好”，自己收起。
 * - 两样都有时，圆钮在胶囊左头，里外两圈各是一样的进度，右边两行字对齐写。
 *
 * `roomy` 为假时（订阅页、多选时）写不下字，只画圈，悬停写全。
 */
export function TaggingActivity({
  slot,
  collapsed = false,
  roomy = false,
  onUpdateColors = null,
}: {
  /** 挂在哪一页；不给时总算现在那一页。 */
  slot?: TaggingSlot;
  /** 多选悬浮栏出现、右下角收成一个圆形按钮时（#180）：换成按钮右上角的小圆点，状态仍看得到。 */
  collapsed?: boolean;
  /** 旁边写得下字。 */
  roomy?: boolean;
  /** 颜色补完了、眼前的结果还没算进去：在这里给“更新结果”。 */
  onUpdateColors?: (() => void) | null;
}) {
  const feedback = useTaggingFeedback(slot);
  const pill = useRef<HTMLDivElement>(null);
  const colors = feedback?.colors ?? null;
  const update = colors?.state === "running" || !roomy ? null : onUpdateColors;
  const { mounted, leaving } = useLeaving(colors !== null || update !== null);
  /** 收起途中留着最后写的那句。 */
  const said = useRef<{ colors: ColorProgress; update: (() => void) | null }>({ colors: { state: "done" }, update });
  if (colors || update) said.current = { colors: colors ?? { state: "done" }, update };

  // 顶栏的“按颜色找”暂时打不开时，让画师看见进度在这里。
  const nudged = feedback?.nudged ?? 0;
  const answered = useRef(nudged);
  useEffect(() => {
    if (answered.current === nudged) return;
    answered.current = nudged;
    const ms = reducedNow() ? 0 : tokenMs("--t-indicator");
    if (ms && pill.current) animateSafe(pill.current, { scale: [1, 1.06, 1] }, { duration: ms, easing: "ease-in-out" });
  }, [nudged]);

  if (!feedback) return null;
  const { view } = feedback;
  const away = !feedback.active || undefined;
  if (collapsed) {
    // 小圆点只表示进行中的进度；要画师处理的状态由 WallFloats 另放一个完整的圆钮。
    if (view ? view.needsAction : colors === null) return null;
    const text = [view && i18n.t("tagging:label", { text: view.text }), colors && colorsText(colors)].filter(Boolean);
    return (
      <Tip label={view && !colors ? view.text : text.map((line) => <div key={String(line)}>{line}</div>)} side="top">
        <span
          className="k-tagging-dot"
          data-activity={view?.activity}
          data-pending={(view?.ring.pending && view.activity === "busy") || undefined}
          role="img"
          aria-label={text.join(i18n.t("tagging:activity.separator"))}
          aria-hidden={away}
          inert={away}
        >
          {view ? (
            <Ring className="k-tagging-mini" size={12} radius={4.5} progress={view.ring.arc} />
          ) : (
            <ColorRing className="k-tagging-mini" size={12} radius={4.5} share={shareOf(colors) ?? 0} />
          )}
        </span>
      </Tip>
    );
  }
  if (!view && !mounted) return null;
  const shown = mounted ? said.current : null;
  const wide = roomy && shown !== null;
  return (
    <div
      ref={pill}
      className="k-tagging-pill"
      data-wide={wide || undefined}
      data-leaving={(leaving && !view) || undefined}
      aria-hidden={away}
      inert={away}
    >
      {view ? (
        <TaggingButton view={view} away={away} colors={colors} />
      ) : (
        shown && <ColorMark colors={shown.colors} named={!wide} />
      )}
      {wide && <PillText view={view} {...shown} leaving={leaving} />}
    </div>
  );
}

function ColorRing({
  className,
  size,
  radius,
  share,
}: {
  className: string;
  size: number;
  radius: number;
  share: number;
}) {
  return (
    <svg className={className} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <ColorArc c={size / 2} r={radius} share={share} />
    </svg>
  );
}

/** 只在整理颜色时，胶囊左头的一圈。没有可点的动作，所以不是按钮；旁边不写字时自己带名称与提示。 */
function ColorMark({ colors, named }: { colors: ColorProgress; named: boolean }) {
  const text = colorsText(colors);
  const mark = (
    <span className="k-color-mark" {...(named ? { role: "img", "aria-label": text } : { "aria-hidden": true })}>
      <ColorRing className="k-tagging-ring" size={40} radius={18} share={shareOf(colors) ?? 1} />
      <Palette {...GLYPH} trigger="none" />
    </span>
  );
  return named ? (
    <Tip label={text} side="top">
      {mark}
    </Tip>
  ) : (
    mark
  );
}

/** 胶囊里的字。两样都有时各占一行，名称一列、到哪了一列；只有颜色时上面写在做什么，下面写还剩几张。 */
function PillText({
  view,
  colors,
  update,
  leaving,
}: {
  view: TaggingButtonView | null;
  colors: ColorProgress;
  update: (() => void) | null;
  leaving: boolean;
}) {
  const { t } = useTranslation(["colors", "tagging"]);
  const left = colors.state === "running" && t("palettes.left", { count: colors.left });
  const refresh = update && (
    <button type="button" className="k-pill-update" onClick={update}>
      {t("palettes.refresh")}
    </button>
  );
  return (
    <div className="k-pill-fold" data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <div className="k-pill-text" data-both={view !== null || undefined}>
          {view ? (
            <>
              <span>{t("tagging:brief.name")}</span>
              <b>{taggingBrief(view)}</b>
              <span>{t("palettes.name")}</span>
              <b>{refresh || left || t("tagging:brief.done")}</b>
            </>
          ) : (
            <>
              <b>{t(left ? "palettes.working" : "palettes.done")}</b>
              {(refresh || left) && <span>{refresh || left}</span>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 自动标签的圆钮（#144、#372、#175）：跟着正在看的那一页，图片页在缩放滑块左边，订阅页与图片大小排成一组，
 * 没有图库或没登录的空页单独一个。外圈是进度环：下载看字节，打标看这一轮；还没有比例时整圈慢慢明暗。
 * 状态、外圈与动作都来自主窗口唯一的 TaggingFeedbackProvider，这里只画和转交点击。`colors` 不是 null 时里面多一圈整理颜色的进度，悬停多写一句。
 *
 * 点击直接操作：打标中暂停（一键让出显卡）、轮次中间的空档打开设置 › 自动标签、暂停时继续、有图没有完成时重试、
 * 需要下载时下载，出错与不可用打开设置。悬停时图标变成点击后的动作。右键是暂停、查看这些图、忽略与自动标签设置。
 * 不是现在那一页的圆钮留在原处但不能操作（`inert`），通知定位也不归它。
 */
function TaggingButton({
  view,
  away,
  colors,
}: {
  view: TaggingButtonView;
  away: true | undefined;
  colors: ColorProgress | null;
}) {
  const feedback = useTaggingFeedback()!;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const { label, text, activity, ring } = view;
  const pending = (ring.pending && activity === "busy") || undefined;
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
            {colors && <div className="k-tip-more">{colorsText(colors)}</div>}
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
          <Ring className="k-tagging-ring" size={40} radius={18} progress={ring.arc} colors={shareOf(colors)} />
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
