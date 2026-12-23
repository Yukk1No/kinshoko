import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SelectionBar } from "../library/SelectionBar";
import { arcSpring } from "../ui/motion";
import { useReducedMotion } from "../ui/reducedMotion";
import { DensityIsland } from "./DensityIsland";
import { densityMorphRises, selectionBarCompact, selectionBarPlacement } from "./selectionBarPlacement";
import { noticeAnchor, rowTopOf } from "./noticeAnchor";
import { useTaggingButtonShown, useTaggingFeedback } from "../tagging/TaggingFeedbackProvider";

/** 圆形按钮的宽度。 */
const KNOB = 40;
/** 圆形按钮形变成滑条后的宽度（宽窗口下的值，窄窗口下实际更窄，只会更早改为向上）。 */
const SLIDER = 214;
/** 向上展开时升起的高度：越过悬浮栏（高 56 px）再隔开 8 px，与 wall/wall-floats.css 的 --density-rise 相同。 */
const RISE = 64;
/** 多选时要画师处理的打标圆钮（#175）留在那一组里占的宽度：40 加间距 8。 */
const BADGE = 48;

/**
 * 浮在图片墙上的两样东西（#180）：底部的多选悬浮栏，和右下角那一组（打标图标在图片大小浮岛左边）。
 * 图片大小平时是一个圆形按钮；悬浮栏出现时打标图标也收成它上面的小圆点让位，悬浮栏按 selectionBarPlacement
 * 避开它，实在放不下时圆形按钮暂时隐藏。三者同时用 Dock 的形变弹簧，减少动画时直接到位。
 * 圆形按钮形变为滑条时（#452）悬浮栏与打标圆钮不动：左边有打标圆钮、或离悬浮栏太近（densityMorphRises）时滑条往上升。
 * 放在图片墙所在的定位容器里，宽度量的就是这个容器。
 * 多选时要画师处理的打标状态（需要下载、出错、不可用、有图没有完成，#175）不缩成小圆点：完整的圆钮留在圆形按钮
 * 左边；连同它放不下时单独升到悬浮栏上方，右边与那一组对齐。
 */
export function WallFloats({
  bar,
  tagging,
  density,
  inspectorElement = null,
}: {
  /** 多选悬浮栏；null 时不显示（单选、没有选择、查看器打开时）。 */
  bar: Omit<ComponentProps<typeof SelectionBar>, "left" | "onWidth"> | null;
  /** 打标图标；collapsed 时换成圆形按钮上的小圆点。 */
  tagging: (collapsed: boolean) => ReactNode;
  /** 图片大小浮岛；null 时不显示（查看器打开时）。 */
  density: Omit<ComponentProps<typeof DensityIsland>, "rise" | "onRising"> | null;
  /** 浮在主区上面的详情面板；通知以它的左边为右边界。 */
  inspectorElement?: HTMLElement | null;
}) {
  const reduced = useReducedMotion();
  const corner = useRef<HTMLDivElement>(null);
  const [wallWidth, setWallWidth] = useState(0);
  const [cornerRight, setCornerRight] = useState(24);
  // 完整与紧凑两种悬浮栏各自量到的宽度。
  const [widths, setWidths] = useState({ full: 0, compact: 0 });
  const [rising, setRising] = useState(false);
  const { shown: badgeShown, needsAction } = useTaggingButtonShown();
  useLayoutEffect(() => {
    const own = corner.current;
    const host = own?.parentElement;
    if (!own || !host) return;
    // 先读后写；和上一次量到的一样时不排更新（面板滑动中这里每帧都会被叫到）。
    let last: { width: number; right: number } | null = null;
    const measure = () => {
      const width = host.clientWidth;
      // 右边距随容器查询变化（窄时 16 px）。
      const right = parseFloat(getComputedStyle(own).right) || 0;
      if (last?.width !== width) setWallWidth(width);
      if (last?.right !== right) setCornerRight(right);
      last = { width, right };
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const collapsed = bar !== null;
  const compact = selectionBarCompact(wallWidth, widths.full);
  const barWidth = compact ? widths.compact : widths.full;
  const onWidth = (width: number, compactBar: boolean) => {
    const key = compactBar ? "compact" : "full";
    setWidths((w) => (w[key] === width ? w : { ...w, [key]: width }));
  };
  const action = collapsed && needsAction;
  const { raised, cornerLeft, lift } = badgePlacement({ wallWidth, barWidth, cornerRight, action, rising });
  const place = selectionBarPlacement({ wallWidth, barWidth, cornerLeft });

  useNoticeAnchor(corner, { rising, bar: bar !== null, viewer: density === null, raised, lift }, inspectorElement);

  const hideCorner = collapsed && wallWidth > 0 && barWidth > 0 && place.hideCorner;
  /** 圆形按钮左边是完整的打标圆钮（不是小圆点、没有单独升起）。 */
  const fullBadge = badgeShown && !raised && (!collapsed || action);
  // 悬浮栏收起后它的宽度还记着，所以只在它出现时比。
  const rise =
    fullBadge || (collapsed && densityMorphRises({ barRight: place.left + barWidth, cornerLeft, grow: SLIDER - KNOB }));
  const morph = reduced ? { duration: 0 } : arcSpring.morph;
  return (
    <>
      <motion.div
        ref={corner}
        className="k-wall-corner"
        data-collapsed={collapsed || undefined}
        aria-hidden={hideCorner || undefined}
        inert={hideCorner}
        animate={{ opacity: hideCorner ? 0 : 1, scale: hideCorner ? 0.6 : 1 }}
        transition={morph}
      >
        <motion.div
          className="k-wall-badge"
          data-full={fullBadge || undefined}
          initial={false}
          animate={{ y: rising ? -RISE : 0 }}
          transition={morph}
        >
          {!raised && tagging(collapsed && !action)}
        </motion.div>
        {density && <DensityIsland {...density} rise={rise} onRising={setRising} />}
      </motion.div>
      {raised && (
        <motion.div className="k-wall-raised" initial={false} animate={{ y: -lift }} transition={morph}>
          {tagging(false)}
        </motion.div>
      )}
      <AnimatePresence>
        {bar && (
          <SelectionBar key="selbar" {...bar} left={place.left + barWidth / 2} compact={compact} onWidth={onWidth} />
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * 多选时要画师处理的打标圆钮放在哪（#175）：放得下就留在圆形按钮左边（那一组的左缘再左移 BADGE），
 * 连同它悬浮栏放不下时升到悬浮栏上方（raised），那一组只剩圆形按钮。还没量到宽度时不升起。
 * 升起的圆钮与滑条右缘、高度相同：圆形按钮形变成滑条升起时（rising）圆钮再往上让出 RISE（lift）。
 */
export function badgePlacement({
  wallWidth,
  barWidth,
  cornerRight,
  action,
  rising = false,
}: {
  wallWidth: number;
  barWidth: number;
  cornerRight: number;
  action: boolean;
  rising?: boolean;
}): { raised: boolean; cornerLeft: number; lift: number } {
  const knobLeft = wallWidth - cornerRight - KNOB;
  const raised =
    action &&
    wallWidth > 0 &&
    barWidth > 0 &&
    selectionBarPlacement({ wallWidth, barWidth, cornerLeft: knobLeft - BADGE }).hideCorner;
  return { raised, cornerLeft: action && !raised ? knobLeft - BADGE : knobLeft, lift: raised && rising ? RISE : 0 };
}

/** 通知停靠的位置写到根元素上（--k-notice-right、--k-notice-bottom、--k-notice-max），toast.css 与导入任务卡按它定位。 */
export const NOTICE_VARS = ["--k-notice-right", "--k-notice-bottom", "--k-notice-max"] as const;

/** 通知定位现在归哪一页（根元素的 `data-notice-host`）：只有它写、清通知的根变量，退场页的晚回调不抢。 */
export const noticeOwner = () => document.documentElement.dataset.noticeHost;

/** 接管通知定位。 */
export function claimNotice(owner: string) {
  document.documentElement.dataset.noticeHost = owner;
}

/** 交还通知定位：只有现在的主人（或没有主人时）才去掉根变量，通知回到窗口右下角。 */
export function releaseNotice(owner: string) {
  const root = document.documentElement;
  const now = noticeOwner();
  if (now !== undefined && now !== owner) return;
  if (now === owner) delete root.dataset.noticeHost;
  for (const name of NOTICE_VARS) root.style.removeProperty(name);
}

/**
 * 写通知的根变量；别的页拥有定位时不写。根元素上的自定义属性一变，整页都要重算样式，
 * 所以和根上现在的值一样时不写（比的是根上的值，不是上次写的：交还或别的页会改掉它们）。
 */
export function writeNotice(owner: string, anchor: { right: number; bottom: number; maxWidth: number }) {
  const now = noticeOwner();
  if (now !== undefined && now !== owner) return;
  const root = document.documentElement.style;
  // 多出的空地不改变通知宽度，侧栏开合时也就不用为它重算整页样式。
  const limit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--notice-max-w"));
  const maxWidth = Math.min(anchor.maxWidth, limit || anchor.maxWidth);
  const values = [`${anchor.right}px`, `${anchor.bottom}px`, `${maxWidth}px`];
  NOTICE_VARS.forEach((name, i) => {
    if (root.getPropertyValue(name) !== values[i]) root.setProperty(name, values[i]);
  });
}

/** 图片墙右下角之外，还要算进底排的浮动件：单独升起的打标圆钮、多选悬浮栏、查看器工具条。 */
const ROW_SELECTORS = [".k-wall-raised", ".selbar-float", ".viewer-dock"];

/**
 * 量出通知该停在哪（#609，规则见 noticeAnchor）：图片墙区域、右下角那一组、多选悬浮栏、查看器工具条
 * 变了就重量。卸载时（离开图库工作区）交还，通知回到窗口右下角。主窗口的打标反馈说图片页是现在那一页时（#175）
 * 接管定位；不是时不写，留给接管的那一页。空页（没有图库）也用它，`owner` 写 "empty"。
 */
export function useNoticeAnchor(
  corner: React.RefObject<HTMLElement | null>,
  {
    rising,
    bar,
    viewer,
    raised,
    lift = 0,
  }: { rising: boolean; bar: boolean; viewer: boolean; raised?: boolean; lift?: number },
  inspectorElement: HTMLElement | null,
  owner: "wall" | "empty" = "wall",
) {
  const feedback = useTaggingFeedback(owner);
  /** 有主窗口的打标反馈时：这一页是现在那一页才接管；没有时（单独排版）照旧，不抢别人已经拿着的定位。 */
  const claim = feedback ? feedback.active && feedback.slot !== null : false;
  const active = feedback?.active ?? true;
  // biome-ignore lint/correctness/useExhaustiveDependencies(bar): 悬浮栏出现或收起时重量（它不在这个组件的 DOM 引用里，按选择器找）
  // biome-ignore lint/correctness/useExhaustiveDependencies(viewer): 查看器开合时重量（工具条在查看器里，按选择器找）
  // biome-ignore lint/correctness/useExhaustiveDependencies(raised): 打标圆钮单独升起或落回时重量
  useLayoutEffect(() => {
    const own = corner.current;
    const host = own?.parentElement;
    // 不是现在那一页：交还（还是自己的时候），留给接管的那一页；接管的那一页没有浮件时通知回到窗口右下角。
    if (!active) return releaseNotice(owner);
    if (!own || !host) return;
    if (claim) claimNotice(owner);
    const measure = () => {
      const rows = [rowTopOf(own, rising ? RISE : 0)];
      for (const selector of ROW_SELECTORS) {
        const element = host.querySelector<HTMLElement>(selector);
        if (element)
          rows.push(
            selector === ".viewer-dock"
              ? host.getBoundingClientRect().bottom - element.getBoundingClientRect().top
              : rowTopOf(element, selector === ".k-wall-raised" ? lift : 0),
          );
      }
      const box = host.getBoundingClientRect();
      // 图片墙藏起来时（切到订阅页等）交还：通知回到窗口右下角，或由接管的那一页摆。
      if (box.width === 0) return releaseNotice(owner);
      writeNotice(
        owner,
        noticeAnchor({
          host: box,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          inset: Number.parseFloat(getComputedStyle(own).right) || 0,
          rowTop: Math.max(...rows),
          rightBoundary: inspectorElement?.getBoundingClientRect().left,
        }),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    if (inspectorElement) observer.observe(inspectorElement);
    for (const selector of ROW_SELECTORS) {
      const element = host.querySelector(selector);
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [corner, rising, bar, viewer, raised, lift, inspectorElement, active, claim, owner]);
  useLayoutEffect(() => () => releaseNotice(owner), [owner]);
}
