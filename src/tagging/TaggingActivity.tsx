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
  XSmall,
} from "kubai-icons-react/line";
import { OnePan, Pans } from "../colors/Pans";
import { i18n } from "../i18n";
import { formatBytes, percentOf } from "../i18n/format";
import { MenuItem, MenuSeparator, PointerMenu } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { animateSafe, tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { IslandSlot, useIslandSquash } from "../ui/Island";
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

const shareOf = (colors: ColorProgress) => (colors.state === "running" ? colors.share : 1);
const colorsText = (colors: ColorProgress) =>
  colors.state === "running"
    ? i18n.t("tagging:activity.parts", {
        first: i18n.t("colors:palettes.working"),
        second: i18n.t("colors:palettes.left", { count: colors.left }),
      })
    : i18n.t("colors:palettes.done");

/**
 * 右下角的后台进度：自动标签与整理颜色共用这一处，像手机上的灵动岛——一块玻璃，里面有什么就长成什么样，不各放一个。
 *
 * - 只有自动标签时是圆钮（见 TaggingButton）；需要下载、正在下载模型时旁边写出来（DownloadPrompt）。
 * - 整理颜色画成一只水彩盘（`Pans`），格子一个个上色，旁边写“整理颜色 剩 435 张”；补完写一下“颜色已整理好”，自己收起。
 * - 两样都有时圆钮在左头，中间一道细线，各是一个记号加一句剩多少。
 *
 * 几种样子之间不换元件：外壳一直是同一块，各格（IslandSlot）自己伸缩、内容交错着换。
 * `roomy` 为假时（订阅页、多选时）写不下字：只有颜色时水彩盘摆成一圈，两样都有时圆钮角上挂一格，悬停写全。
 */
export function TaggingActivity({
  slot,
  collapsed = false,
  roomy = false,
}: {
  /** 挂在哪一页；不给时总算现在那一页。 */
  slot?: TaggingSlot;
  /** 多选悬浮栏出现、右下角收成一个圆形按钮时（#180）：换成按钮右上角的小圆点，状态仍看得到。 */
  collapsed?: boolean;
  /** 旁边写得下字。 */
  roomy?: boolean;
}) {
  const { t } = useTranslation("colors");
  const feedback = useTaggingFeedback(slot);
  const pill = useRef<HTMLDivElement>(null);
  const view = feedback?.view ?? null;
  const colors = feedback?.colors ?? null;
  const { mounted, leaving } = useLeaving(view !== null || colors !== null, "--t-island");
  /** 收起途中留着最后的样子。 */
  const last = useRef<{ view: TaggingButtonView | null; colors: ColorProgress | null }>({ view, colors });
  if (view || colors) last.current = { view, colors };
  const prompt = roomy && feedback?.downloadPrompt && view ? view : null;
  const wide = roomy && (colors !== null || prompt !== null);
  const running = colors?.state === "running";
  const skin = useIslandSquash(`${view !== null}/${wide}/${running}/${prompt?.status.state}`);

  // 顶栏的“按颜色找”暂时打不开时，让画师看见进度在这里。
  const nudged = feedback?.nudged ?? 0;
  const answered = useRef(nudged);
  useEffect(() => {
    if (answered.current === nudged) return;
    answered.current = nudged;
    const ms = reducedNow() ? 0 : tokenMs("--t-island");
    if (ms && pill.current)
      animateSafe(
        pill.current,
        { scale: ["1 1", "1.05 0.95", "0.985 1.03", "1.008 0.995", "1 1"] },
        { duration: ms, easing: "ease-in-out" },
      );
  }, [nudged]);

  if (!feedback) return null;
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
            colors && <OnePan share={shareOf(colors)} />
          )}
        </span>
      </Tip>
    );
  }
  if (!mounted) return null;
  // 只剩自动标签时退场的是圆钮本身，整颗缩走；有字时字先让开，胶囊收成一个圆再缩走。
  const star = leaving ? (last.current.colors ? null : last.current.view) : view;
  const mark = !roomy && !view ? (colors ?? (leaving && !star ? last.current.colors : null)) : null;
  const said = roomy && !leaving ? colors : null;
  const asked = leaving ? null : prompt;
  return (
    <div
      ref={pill}
      className="k-tagging-pill"
      data-wide={said || asked ? "" : undefined}
      data-prompt={asked ? "" : undefined}
      data-leaving={leaving ? (star || mark ? "round" : "wide") : undefined}
      aria-hidden={away}
      inert={away || leaving}
    >
      <span ref={skin} className="k-island-skin" aria-hidden="true" />
      <IslandSlot id={star ? "star" : mark ? "mark" : null} clip={false}>
        {star ? (
          <TaggingButton view={star} away={away} colors={colors} badge={!wide} />
        ) : (
          mark && <ColorMark colors={mark} />
        )}
      </IslandSlot>
      <div className="k-pill-text">
        <IslandSlot id={asked && asked.status.state} order={0}>
          {asked && <DownloadPrompt view={asked} split={said !== null} />}
        </IslandSlot>
        {/* 圆钮的名称里已经念过剩多少。 */}
        <IslandSlot id={said && view && !asked ? "tags" : null} order={0}>
          <span className="k-pill-tags" aria-hidden="true">
            {view && taggingBrief(view)}
          </span>
        </IslandSlot>
        <IslandSlot id={said && "pans"} order={0}>
          <span className="k-pill-pans" data-lead={!view || undefined} data-done={!running || undefined}>
            {said && <Pans share={shareOf(said)} />}
          </span>
        </IslandSlot>
        <IslandSlot id={said && running && !view ? "name" : null} order={1}>
          <span className="k-pill-name">{t("palettes.name")}</span>
        </IslandSlot>
        <IslandSlot id={said && (running ? "left" : "done")} order={2}>
          {said?.state === "running" ? (
            <span className="k-pill-left">
              {view && <span className="sr-only">{t("palettes.name")}</span>}
              {t("palettes.left", { count: said.left })}
            </span>
          ) : (
            <span className="k-pill-name is-last">{t("palettes.done")}</span>
          )}
        </IslandSlot>
      </div>
    </div>
  );
}

/**
 * 圆钮旁边写出要下载模型：下载了有什么用、多大、“下载”按钮和收成圆钮的 ×；下载中只写进度，暂停照旧点圆钮。
 * 字在圆钮的名称里已经有，读屏不重复念。`split` 时后面还写着整理颜色，用一道短细线隔开。
 */
function DownloadPrompt({ view: { status }, split }: { view: TaggingButtonView; split: boolean }) {
  const { t } = useTranslation("tagging");
  const feedback = useTaggingFeedback()!;
  if (status.state === "downloading")
    return (
      <span className="k-pill-ask" data-split={split || undefined}>
        <span aria-hidden="true">
          {t("prompt.downloading", { percent: percentOf(status.downloaded, status.total) })}
        </span>
      </span>
    );
  if (status.state !== "needsDownload") return null;
  const resume = status.downloaded > 0;
  return (
    <span className="k-pill-ask" data-split={split || undefined}>
      <span className="k-pill-why" aria-hidden="true">
        {t("prompt.why")}
      </span>
      <span className="k-pill-size" aria-hidden="true">
        {resume ? t("prompt.got", { percent: percentOf(status.downloaded, status.size) }) : formatBytes(status.size)}
      </span>
      <button type="button" className="k-btn is-sm is-primary" onClick={() => feedback.run("download")}>
        <span className="k-label">{resume ? t("prompt.resume") : t("prompt.download")}</span>
      </button>
      <Tip label={t("prompt.hide")} side="top">
        <button
          type="button"
          className="k-icon-btn is-sm"
          aria-label={t("prompt.hide")}
          data-kubai-trigger
          onClick={feedback.hideDownloadPrompt}
        >
          <XSmall size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />
        </button>
      </Tip>
    </span>
  );
}

/** 只在整理颜色、旁边又写不下字：水彩盘摆成一圈。没有可点的动作，所以不是按钮，自己带名称与提示。 */
function ColorMark({ colors }: { colors: ColorProgress }) {
  const text = colorsText(colors);
  return (
    <Tip label={text} side="top">
      <span className="k-color-mark" role="img" aria-label={text}>
        <Pans share={shareOf(colors)} round />
        <Palette {...GLYPH} size={14} trigger="none" />
      </span>
    </Tip>
  );
}

/**
 * 自动标签的圆钮（#144、#372、#175）：跟着正在看的那一页，图片页在缩放滑块左边，订阅页与图片大小排成一组，
 * 没有图库或没登录的空页单独一个。外圈是进度环：下载看字节，打标看这一轮；还没有比例时整圈慢慢明暗。
 * 状态、外圈与动作都来自主窗口唯一的 TaggingFeedbackProvider，这里只画和转交点击。`colors` 不是 null 时也在整理颜色，悬停多写一句；
 * `badge` 时旁边没有写它，角上挂一格正在上的颜料。
 *
 * 点击直接操作：打标中暂停（一键让出显卡）、轮次中间的空档打开设置 › 自动标签、暂停时继续、有图没有完成时重试、
 * 需要下载时下载，出错与不可用打开设置。悬停时图标变成点击后的动作。右键是暂停、查看这些图、忽略与自动标签设置。
 * 不是现在那一页的圆钮留在原处但不能操作（`inert`），通知定位也不归它。
 */
function TaggingButton({
  view,
  away,
  colors,
  badge,
}: {
  view: TaggingButtonView;
  away: true | undefined;
  colors: ColorProgress | null;
  badge: boolean;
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
          <Ring className="k-tagging-ring" size={40} radius={18} progress={ring.arc} />
          <span className="k-tagging-glyph" data-morph={view.morph || undefined}>
            <span className="k-tagging-now">{stateIcon(view)}</span>
            {view.morph && <span className="k-tagging-next">{ACT_ICON[view.act]}</span>}
          </span>
          {badge && colors && (
            <span className="k-tagging-dot">
              <OnePan share={shareOf(colors)} />
            </span>
          )}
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
