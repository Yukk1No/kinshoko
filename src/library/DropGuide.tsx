import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Download, FolderOpen } from "kubai-icons-react/line";
import { useUiScale } from "../shell/uiScale";
import { animateSafe, motionTiming } from "../ui/motion";
import { Name } from "../ui/Name";
import { PAD } from "../wall/wallShared";
import { DROP_SLOT_RATIO, dropFolder, useFileDrag, type DropFolder } from "./fileDrag";

/**
 * 从窗口外拖着文件时，松手会放到哪里（design/ui-system/interaction-flows/external-drop.md）。
 *
 * 正在看普通文件夹时，图片墙压暗，第一格放一叠白纸，写明图库或上级、文件夹与张数；指着侧栏别的文件夹时跟着改。
 * 看的不是普通文件夹，或图片墙被查看器盖着（`covered`）时，用窗口中间的提示卡。
 */
export function DropGuide({
  covered,
  cellWidth,
  scrollTop,
}: {
  covered: boolean;
  /** 图片墙第一格的宽度；还没排过版时为空。 */
  cellWidth: () => number | null;
  /** 图片墙此刻往下滚了多少。 */
  scrollTop: () => number;
}) {
  const { t } = useTranslation("importing");
  const drag = useFileDrag();
  if (!drag || drag.refused) return null;
  const folder = dropFolder(drag);
  if (drag.viewed && folder && !covered) {
    return <DropSlot folder={folder} count={drag.count} cellWidth={cellWidth} scrollTop={scrollTop} />;
  }
  const target = folder?.path.at(-1) ?? drag.library;
  return createPortal(
    <div className="k-drop-hint" aria-live="polite">
      <span className="k-drop-hint-card" role="img" aria-label={target ? t("drop.into", { target }) : t("drop.choose")}>
        <Download size={16} strokeWidth={1.75} aria-hidden="true" trigger="none" />
        {target && <Name>{target}</Name>}
      </span>
    </div>,
    document.body,
  );
}

/** 收回借出的侧栏时，副本照着图片墙正在走的那段滑动走：侧栏还没滑到头就离开也不横跳，不比图片慢。 */
function slideWithWall(ghost: HTMLElement) {
  const slide = ghost.parentElement
    ?.querySelector(".wall-area > .wall")
    ?.getAnimations()
    .find((animation) => "transitionProperty" in animation && animation.transitionProperty === "translate");
  if (!slide) return;
  const effect = slide.effect as KeyframeEffect;
  const copy = ghost.animate(effect.getKeyframes() as Keyframe[], effect.getTiming());
  if (slide.startTime !== null) copy.startTime = slide.startTime;
}

/**
 * 虚位拿掉时原处留一个读屏读不到的副本淡出：压暗慢慢退，图片从旧位置滑回来，不在一帧里整个消失。
 * 从此刻的样子接着退，刚拖进来又离开也不闪。React 在移除节点之前清理 ref。
 */
function leaveGhost(el: HTMLDivElement | null) {
  if (!el) return;
  return () => {
    const root = getComputedStyle(document.documentElement);
    const dim = motionTiming(root, "--t");
    if (!dim.duration) return;
    const parts = (node: HTMLElement) => node.querySelectorAll<HTMLElement>(".wall-drop-sheet, .wall-drop-cover");
    const now = (node: Element) => getComputedStyle(node).opacity;
    const slot = el.querySelector(".wall-drop-slot");
    const from = { dim: now(el), slot: slot && now(slot) };
    // 纸还在往下落时就离开：停在此刻的样子淡出，不先跳到落定的位置。
    const poses = Array.from(parts(el), (sheet) => {
      const { opacity, translate, rotate } = getComputedStyle(sheet);
      return { opacity, translate, rotate };
    });
    const ghost = el.cloneNode(true) as HTMLElement;
    parts(ghost).forEach((sheet, i) => Object.assign(sheet.style, poses[i]));
    for (const name of ["role", "aria-label", "aria-live"]) {
      ghost.removeAttribute(name);
      ghost.firstElementChild?.removeAttribute(name);
    }
    ghost.setAttribute("aria-hidden", "true");
    ghost.dataset.leaving = "";
    el.after(ghost);
    animateSafe(ghost, [{ opacity: from.dim }, { opacity: 0 }], { ...dim, fill: "forwards" }, () => ghost.remove());
    if (ghost.firstElementChild && from.slot)
      animateSafe(ghost.firstElementChild, [{ opacity: from.slot }, { opacity: 0 }], {
        ...motionTiming(root, "--t-fast"),
        fill: "forwards",
      });
    // StrictMode 会空跑一次清理，节点其实还在。
    queueMicrotask(() => {
      if (el.isConnected) ghost.remove();
      else slideWithWall(ghost);
    });
  };
}

function DropSlot({
  folder,
  count,
  cellWidth,
  scrollTop,
}: {
  folder: DropFolder;
  count?: number;
  cellWidth: () => number | null;
  scrollTop: () => number;
}) {
  const { t } = useTranslation("importing");
  const uiScale = useUiScale();
  const [cell, setCell] = useState<{ width: number | null; scrolled: number }>({ width: null, scrolled: 0 });
  // 墙在拖动期间不改列宽，出现时量一次就够；在画出来之前量好，不会先画错一帧。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 两个取数函数每次渲染都是新的，只读 ref；只在出现和界面缩放变了时量
  useLayoutEffect(() => setCell({ width: cellWidth(), scrolled: scrollTop() }), [uiScale]);
  const { width } = cell;
  const pad = PAD / uiScale;
  // 只滚了几像素时墙照样让出第一格（MasonryWall 的 placeLead），虚位跟着上移，与旁边的图对齐；滚得更多时盖在画面左上角。
  const top = cell.scrolled < pad ? pad - cell.scrolled : pad;
  const target = folder.path.at(-1) ?? folder.library;
  const above = folder.path.length > 1 ? folder.path.slice(0, -1).join(" / ") : folder.library;
  return (
    <div ref={leaveGhost} className="wall-drop" aria-live="polite">
      {width !== null && (
        <div
          className="wall-drop-slot"
          role="img"
          aria-label={count === undefined ? t("drop.into", { target }) : t("drop.intoCount", { target, count })}
          style={{
            left: pad,
            top,
            width,
            height: width * DROP_SLOT_RATIO,
            maxHeight: `calc(100% - ${pad * 2}px)`,
          }}
        >
          <i className="wall-drop-sheet" />
          <i className="wall-drop-sheet" />
          <i className="wall-drop-sheet" />
          <div className="wall-drop-cover">
            <span className="wall-drop-icon">
              <FolderOpen size={20} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            </span>
            <Name className="k-description">{above}</Name>
            <Name className="k-title wall-drop-name">{target}</Name>
            {count !== undefined && <span className="wall-drop-count">{t("drop.count", { count })}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
