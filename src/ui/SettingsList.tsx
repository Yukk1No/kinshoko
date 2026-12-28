import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft } from "kubai-icons-react/line";
import { DialogFooter } from "./DialogShell";
import { WarnIcon } from "./WarnIcon";
import { Tip } from "./Tip";
import { ScrollArea } from "./ScrollArea";

/** 标题和外壳右上角的关闭按钮占同一行，下面的控件单独滚动。 */
export function SettingsPage({ title, mark, children }: { title: string; mark?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="k-set-page-head" data-tauri-drag-region="deep">
        <h3 className="k-title">{title}</h3>
        {mark}
      </div>
      <ScrollArea className="k-set-main-area">
        <div className="k-set-main">{children}</div>
      </ScrollArea>
    </>
  );
}

/**
 * 设置里的二级页（从备份文件恢复、确认旧名称、Eagle 报告）：占住同一个右栏，外框不变，左上角返回上一页。不在设置上再叠一个大对话框。
 * 标题、正文、底栏的分工同对话框外壳：正文滚动，底栏留在原处；只读的页没有底栏。挂上时焦点落在返回按钮。
 * 外层滚动区只在很矮时才滚（最小窗口放大到 150% 以上）：那时标题、正文与底栏一起滚。
 */
export function SettingsSubpage({
  title,
  description,
  back,
  busy = false,
  onBack,
  footer,
  className = "",
  children,
}: {
  title: string;
  description?: ReactNode;
  /** 返回按钮上的字，写回到哪里（“返回备份”）。 */
  back: string;
  busy?: boolean;
  onBack: () => void;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const backButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useLayoutEffect(() => backButton.current?.focus({ preventScroll: true }), []);
  return (
    <ScrollArea className="k-set-subpage-area">
      <section className={`k-set-subpage ${className}`} aria-labelledby={titleId} data-tauri-drag-region>
        <div className="k-set-page-head is-sub" data-tauri-drag-region="deep">
          <button
            ref={backButton}
            type="button"
            className="k-btn is-sm is-quiet k-set-back"
            disabled={busy}
            onClick={onBack}
            data-kubai-trigger
          >
            <ArrowLeft size={14} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
            <span className="k-label">{back}</span>
          </button>
          <h3 className="k-title" id={titleId}>
            {title}
          </h3>
          {description && <p className="k-description">{description}</p>}
        </div>
        <ScrollArea className="k-set-main-area">
          <div className="k-set-main" data-tauri-drag-region>
            {children}
          </div>
        </ScrollArea>
        {footer && (
          <div className="k-set-subpage-foot" data-tauri-drag-region="deep">
            <DialogFooter>{footer}</DialogFooter>
          </div>
        )}
      </section>
    </ScrollArea>
  );
}

/** 行里唯一的控件是开关时，整行都是它的热区；点在控件自己上面不重复切换。键盘直接操作开关。 */
function toggleRow(e: MouseEvent<HTMLElement>) {
  const controls = e.currentTarget.querySelectorAll<HTMLElement>(
    ".k-list-end :is(button, input:not([aria-hidden]), select, textarea, a, [role='switch'])",
  );
  const [control] = controls;
  if (controls.length !== 1 || control.getAttribute("role") !== "switch") return;
  if (control.contains(e.target as Node) || (e.target as Element).closest("input")) return;
  control.click();
}

/**
 * 设置与对话框里的一行（设计系统 SettingsList）：图标、名称、右侧控件，一般没有描述行。
 * `hint` 是名称说不清时的补充：鼠标悬停整行时是提示；键盘聚焦到这一行的控件时显示在名称下方，
 * 并经 `aria-describedby` 读给读屏软件。`description` 是要一直看得到的说明：常显在名称下方，
 * 同样挂到控件的 `aria-describedby` 上，不再弹提示。`meta` 是这一项的当前状态（版本、进度、位置），
 * 用 `ink-2` 小字放在控件左边；`warn` 是需要用户处理的问题，仍在名称下方占一行。
 * 设置项改动即生效，不加“保存”按钮。`label` 给整行一个无障碍名称（例如快捷键行按动作名查找）。
 */
export function SettingsRow({
  icon,
  title,
  hint,
  description,
  meta,
  warn,
  children,
  label,
  className = "",
  below,
}: {
  icon?: ReactNode;
  title: ReactNode;
  hint?: string;
  description?: string;
  meta?: ReactNode;
  warn?: ReactNode;
  children?: ReactNode;
  label?: string;
  className?: string;
  /** 行下方展开的内容（例如预览、确认、编辑器），与这一行同属一项。 */
  below?: ReactNode;
}) {
  const hintId = useId();
  const note = description ?? hint;
  const row = useRef<HTMLLIElement>(null);
  // 行下方的内容出现时展开、消失时收起（#310）：收起的过渡里仍画着上一次的内容，收完再卸掉。
  const belowOpen = below !== undefined && below !== null && below !== false;
  const lastBelow = useRef<ReactNode>(null);
  const belowArea = useRef<HTMLDivElement>(null);
  const [, setBelowCleared] = useState(0);
  if (belowOpen) lastBelow.current = below;
  const clearBelow = () => {
    lastBelow.current = null;
    setBelowCleared((n) => n + 1);
  };
  // 没有过渡可等（减弱动效时时长为 0，不会有 transitionend）就立刻卸掉。
  // biome-ignore lint/correctness/useExhaustiveDependencies(clearBelow): 只在展开、收起时判断；clearBelow 每次渲染都是新函数
  useLayoutEffect(() => {
    if (belowOpen || lastBelow.current === null || !belowArea.current) return;
    const durations = getComputedStyle(belowArea.current)
      .transitionDuration.split(",")
      .map((d) => parseFloat(d) || 0);
    if (Math.max(0, ...durations) === 0) clearBelow();
  }, [belowOpen]);
  // 控件由调用方给出（开关、下拉、按钮，或行下方的文件输入与按钮）：把补充说明挂到这一行的每个控件上。
  useLayoutEffect(() => {
    if (!note) return;
    const controls =
      row.current?.querySelectorAll<HTMLElement>(
        ":is(.k-set-row-main .k-list-end, .k-set-row-below) :is(button, input, select, textarea, [role='switch'], [tabindex])",
      ) ?? [];
    for (const control of controls) {
      const ids = (control.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
      if (!ids.includes(hintId)) control.setAttribute("aria-describedby", [...ids, hintId].join(" "));
    }
  });
  return (
    <Tip label={description ? undefined : hint} focus={false} align="start">
      <li ref={row} className={`k-list-row k-set-row ${className}`} aria-label={label}>
        <div className="k-set-row-main" onClick={toggleRow}>
          {icon && (
            <span className="k-list-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <div className="k-list-text">
            <div className="k-list-title">{title}</div>
            {note && (
              <p id={hintId} className={description ? "k-list-desc" : "k-description"}>
                {note}
              </p>
            )}
            {warn && (
              <p className="k-list-desc is-warn">
                <WarnIcon />
                {warn}
              </p>
            )}
          </div>
          {(meta !== undefined || children !== undefined) && (
            <div className="k-list-end">
              {meta !== undefined && <span className="k-list-meta">{meta}</span>}
              {children}
            </div>
          )}
        </div>
        {(belowOpen || lastBelow.current !== null) && (
          <div
            ref={belowArea}
            className="k-set-row-below"
            data-open={belowOpen ? "" : undefined}
            inert={!belowOpen}
            onTransitionEnd={(e) => {
              if (!belowOpen && e.target === e.currentTarget) clearBelow();
            }}
          >
            <div className="k-set-row-below-clip">
              <div className="k-set-row-below-body">{belowOpen ? below : lastBelow.current}</div>
            </div>
          </div>
        )}
      </li>
    </Tip>
  );
}

/**
 * 一组行：一块没有描边的浅暖沙托盘（`.k-tray`），直接落在 `--paper-0` 上，里面不再套卡片。`label` 是这组的
 * 无障碍名称；一页有几组时加 `showLabel`，把它作为微标题写在托盘上方。`note` 是说明这一整组的小字，写在托盘下方。
 */
export function SettingsGroup({
  label,
  showLabel = false,
  note,
  children,
}: {
  label: string;
  showLabel?: boolean;
  note?: ReactNode;
  children: ReactNode;
}) {
  const labelId = useId();
  return (
    <div className="k-set-group">
      {showLabel && (
        <p className="k-section-label" id={labelId}>
          {label}
        </p>
      )}
      <ul
        className="k-list k-tray k-set-list"
        {...(showLabel ? { "aria-labelledby": labelId } : { "aria-label": label })}
      >
        {children}
      </ul>
      {note && <p className="k-description is-spaced">{note}</p>}
    </div>
  );
}

/** 状态胶囊：完成（绿）、注意（橙，默认带警告图标）或普通；胶囊里必须有文字，图标放在文字前。 */
export function StatusPill({
  tone = "plain",
  icon,
  children,
}: {
  tone?: "ok" | "warn" | "plain" | "accent" | "mine";
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <span className={`k-pill${tone === "plain" ? "" : ` is-${tone}`}`}>
      {icon ?? (tone === "warn" && <WarnIcon />)}
      <span className="k-label">{children}</span>
    </span>
  );
}
