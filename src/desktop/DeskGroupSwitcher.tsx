import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Popover } from "@base-ui/react/popover";
import { ChevronDown, FolderInput } from "kubai-icons-react/line";
import { escapeKey } from "../keymap/escape";
import { Name } from "../ui/Name";
import { ScrollArea } from "../ui/ScrollArea";
import { doubleClickSettings, isSecondPress } from "../wall/core/doubleClick";
import { DeskGroupList, GROUP_ROW } from "./DeskGroupList";

/** 名单在第一击就收起。回执前后，同一位置都可能变成另一张图的移出按钮。 */
function guardSecondPress(pane: HTMLElement, pick: MouseEvent) {
  const settings = doubleClickSettings();
  const first = { at: pick.timeStamp, x: pick.clientX, y: pick.clientY };
  const once = { capture: true, once: true };
  const touch = pick instanceof PointerEvent && pick.pointerType === "touch";
  const press = touch ? "pointerdown" : "mousedown";
  const guard = (down: MouseEvent) => {
    if (down.button !== 0 || !(down.target instanceof Element) || !down.target.closest(".desk-plate")) return;
    const next = { at: down.timeStamp, x: down.clientX, y: down.clientY };
    if (touch) {
      // Chromium 会把轻触坐标吸附到可点击元素，合成的 mousedown 也要等到松手。给指尖留 16 CSS px 偏差。
      if (!(down instanceof PointerEvent) || down.pointerType !== "touch") return;
      if (next.at - first.at > settings.intervalMs || Math.hypot(next.x - first.x, next.y - first.y) > 16) return;
    } else if (down.detail < 2 && !isSecondPress(first, next, settings, window.devicePixelRatio)) return;

    // 按下时保留标题焦点。双击间隔只管按下，按住再松手也不能移出。拖走没点成时，下一次按下就作废。
    down.preventDefault();
    const stop = (click: MouseEvent) => {
      if (click.detail === 0) return;
      click.preventDefault();
      click.stopPropagation();
    };
    pane.addEventListener("click", stop, once);
    pane.addEventListener(press, () => pane.removeEventListener("click", stop, true), once);
  };
  // 忙时触摸事件可能晚于计时器送达，用触点时间戳判定间隔。
  pane.addEventListener(press, guard, touch ? once : { ...once, signal: AbortSignal.timeout(settings.intervalMs) });
}

/**
 * 页标题就是组名，点它换组：浮层里是带封面的名单，底下“导入参考组包”。
 * 浮层自己接 Esc（`escapeKey`），一次只收这一层；里面的菜单浮层不在它的 DOM 里，那里的 Esc 只收菜单。
 */
export function DeskGroupSwitcher({
  name,
  open,
  onOpenChange,
  onImport,
  ...list
}: {
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: () => void;
} & Omit<ComponentProps<typeof DeskGroupList>, "home">) {
  const { t } = useTranslation("desktop");
  const trigger = useRef<HTMLButtonElement>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);

  // 窗口变矮不会重新触发 focus。只滚这份名单，别把背后的桌面也带动。
  useLayoutEffect(() => {
    if (!viewport) return;
    const observer = new ResizeObserver(() => {
      const focused = document.activeElement;
      if (!focused || !viewport.contains(focused)) return;
      const row = focused.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      if (!bounds.height) return;
      // DOMRect 包含缩放，scrollTop 用的是布局尺寸。
      const scale = viewport.clientHeight / bounds.height;
      if (row.bottom > bounds.bottom) viewport.scrollTop += (row.bottom - bounds.bottom) * scale;
      else if (row.top < bounds.top) viewport.scrollTop -= (bounds.top - row.top) * scale;
    });
    observer.observe(viewport);
    // 展开“更早”时内容会长高，视口可能已到上限。
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, [viewport]);

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger ref={trigger} className="desk-title">
        <Name>{name}</Name>
        <ChevronDown className="desk-title-chevron" size={13} strokeWidth={2} trigger="none" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        {/* 展开“更早”时只让名单滚动，浮层换到侧面会让指针落在背后的成员图上。 */}
        <Popover.Positioner
          className="k-positioner"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          collisionAvoidance={{ fallbackAxisSide: "none" }}
        >
          <Popover.Popup
            className="k-popup desk-switcher"
            aria-label={t("groups.label")}
            onKeyDown={(e) => {
              if (e.target instanceof Node && e.currentTarget.contains(e.target) && escapeKey(e)) onOpenChange(false);
            }}
          >
            <ScrollArea lane="menu">
              <div
                ref={setViewport}
                className="desk-switcher-list"
                onClickCapture={(e) => {
                  if (e.detail === 0 || !(e.target instanceof Element) || !e.target.closest(`button${GROUP_ROW}`))
                    return;
                  const pane = trigger.current?.closest<HTMLElement>(".reference-groups");
                  if (pane) guardSecondPress(pane, e.nativeEvent);
                }}
              >
                <DeskGroupList {...list} />
              </div>
            </ScrollArea>
            <div className="k-sep" />
            <button type="button" className="k-row desk-switcher-import" data-kubai-trigger onClick={onImport}>
              <span className="k-row-icon" aria-hidden="true">
                <FolderInput size={16} strokeWidth={1.75} trigger="parent" />
              </span>
              <span className="k-label">{t("groups.import")}</span>
            </button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
