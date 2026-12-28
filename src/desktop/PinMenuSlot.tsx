import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
// lucide 1.x 的 FlipHorizontal2 指中线是横的，画的是上下翻转；这里按图形的名字取。
import { TrianglesCenterlineDashedHorizontal, TrianglesCenterlineDashedVertical } from "lucide-react";
import { RotateCcw, RotateCw } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { PinMenu } from "../bindings/PinMenu";
import type { PinMenuAction } from "../ipc";
import { Menu, useMenuInput } from "../ui/Menu";
import { Tip } from "../ui/Tip";

/** 透明度色阶的十格（百分比），从左到右。Ctrl+滚轮每次也取到整十；旧数据里可能有别的值，那时没有一格凸起。 */
export const OPACITY_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

/** 指针在色阶上的横向位置是哪一档；滑出两端停在第一格或最后一格。还没有排版（宽是 0）时没有。 */
export function opacityAt(x: number, strip: { left: number; width: number }): number | null {
  if (strip.width <= 0) return null;
  const cell = Math.floor(((x - strip.left) / strip.width) * OPACITY_STEPS.length);
  return OPACITY_STEPS[Math.min(OPACITY_STEPS.length - 1, Math.max(0, cell))];
}

/**
 * 顶部凹槽的方向键（挂在整份菜单内容外面，先于菜单自己的上下移动）：左右在同一排里走，到头停住；
 * 上下在图标、色阶与第一行之间换。进色阶时落在当前一格，别处的按键照旧交给菜单。
 */
export function moveInPinMenu(e: KeyboardEvent<HTMLElement>) {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  const all = (selector: string) => [...e.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const keys = all(".pin-key");
  const cells = all(".pin-cell");
  const rows = all('.k-item[role^="menuitem"]');
  const at = (list: HTMLElement[]) => list.indexOf(e.target as HTMLElement);
  const current = cells.find((cell) => cell.hasAttribute("data-home"));
  const [key, cell, row] = [at(keys), at(cells), at(rows)];
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  const up = e.key === "ArrowUp";
  const down = e.key === "ArrowDown";

  let to: HTMLElement | undefined;
  if (step && key >= 0) to = keys[key + step] ?? keys[key];
  else if (step && cell >= 0) to = cells[cell + step] ?? cells[cell];
  else if (key >= 0 && (up || down)) to = up ? rows.at(-1) : current;
  // 十格对着上面四个图标：回到这一格上方的那个。
  else if (cell >= 0 && (up || down)) to = up ? keys[Math.floor((cell * keys.length) / cells.length)] : rows[0];
  else if (row === 0 && up) to = current;
  if (!to) return;
  e.preventDefault();
  e.stopPropagation();
  to.focus({ preventScroll: true });
}

/** 凹槽里的一个图标：名称与快捷键只在悬停或键盘走到时的提示里，做完菜单不收。 */
function SlotKey({
  label,
  keys,
  onClick,
  children,
}: {
  label: string;
  keys: string;
  onClick: () => void;
  children: ReactNode;
}) {
  // 指针移到一项上时菜单也会把焦点给它，那不是键盘走到的，提示照常等一会儿再出。
  const keyboard = useMenuInput() === "keyboard";
  return (
    <Tip label={label} keys={keys} side="top" focus={keyboard} hoverable={false}>
      <Menu.Item
        className="pin-key"
        aria-label={label}
        aria-keyshortcuts={keys.replace(" ", "+")}
        data-kubai-trigger=""
        closeOnClick={false}
        onClick={onClick}
      >
        {children}
      </Menu.Item>
    </Tip>
  );
}

/**
 * 菜单顶部的凹槽：上排翻转与旋转四个图标，下排十格透明度。都是看着钉图反复调的动作，做完菜单留着。
 * 色阶点一格就到，按住左右滑动经过哪格就是哪格；指到别的格时读数先变成那一格的。
 */
export function PinMenuSlot({ menu, act }: { menu: PinMenu; act: (action: PinMenuAction) => void }) {
  const { t } = useTranslation("desktop", { keyPrefix: "pinMenu" });
  const readout = useId();
  // 菜单留着时应用壳不再发新的一份，读数由这里记着；换一次菜单整个重建。
  const [opacity, setOpacity] = useState(menu.opacity);
  const chosen = useRef(menu.opacity);
  const [peek, setPeek] = useState<number | null>(null);
  /** 正按着滑动的那个指针。 */
  const sliding = useRef<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const measured = useRef<{ bounds: DOMRect; dpr: number } | null>(null);
  useEffect(() => {
    const cells = strip.current;
    if (!cells) return;
    const invalidate = () => {
      measured.current = null;
    };
    const size = new ResizeObserver(invalidate);
    size.observe(cells);
    // 菜单避让窗口边缘时，定位层可以只平移，色阶自身不改大小。
    const position = new MutationObserver(invalidate);
    const anchor = cells.closest(".k-positioner");
    if (anchor) position.observe(anchor, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", invalidate);
    window.addEventListener("scroll", invalidate, true);
    return () => {
      size.disconnect();
      position.disconnect();
      window.removeEventListener("resize", invalidate);
      window.removeEventListener("scroll", invalidate, true);
    };
  }, []);

  const choose = (value: number) => {
    if (value === chosen.current) return;
    chosen.current = value;
    setOpacity(value);
    act(`opacity:${value}`);
  };
  const under = (e: PointerEvent<HTMLElement>) => {
    const dpr = window.devicePixelRatio;
    if (measured.current?.dpr === dpr) return opacityAt(e.clientX, measured.current.bounds);
    const bounds = e.currentTarget.getBoundingClientRect();
    // 不留住刚打开时的零宽或弹出过渡中的临时位置。
    if (bounds.width > 0 && !e.currentTarget.closest(".k-popup")?.getAnimations().length)
      measured.current = { bounds, dpr };
    return opacityAt(e.clientX, bounds);
  };
  const stop = (e: PointerEvent) => {
    if (sliding.current !== e.pointerId) return;
    sliding.current = null;
    measured.current = null;
  };
  const shown = peek ?? opacity;
  const home = Math.min(100, Math.max(10, Math.round(opacity / 10) * 10));

  return (
    // data-k-row：指针从列表移进凹槽时，列表里那一行不再高亮。
    <div className="pin-slot" data-k-row="pin-slot" data-k-depth={0} data-k-kind="plain">
      <div className="pin-keys" role="group" aria-label={t("turn")}>
        <SlotKey label={t("flipH")} keys="H" onClick={() => act("flipH")}>
          <TrianglesCenterlineDashedVertical size={20} strokeWidth={1.75} />
        </SlotKey>
        <SlotKey label={t("flipV")} keys="V" onClick={() => act("flipV")}>
          <TrianglesCenterlineDashedHorizontal size={20} strokeWidth={1.75} />
        </SlotKey>
        <span className="pin-keys-rule" aria-hidden="true" />
        <SlotKey label={t("rotateCcw")} keys="Shift R" onClick={() => act("rotateCcw")}>
          <RotateCcw size={20} strokeWidth={1.75} trigger="parent" />
        </SlotKey>
        <SlotKey label={t("rotateCw")} keys="R" onClick={() => act("rotateCw")}>
          <RotateCw size={20} strokeWidth={1.75} trigger="parent" />
        </SlotKey>
      </div>
      <div className="pin-scale">
        <div className="pin-scale-head">
          <span>{t("opacity")}</span>
          <span id={readout} className="pin-scale-read" data-peek={shown === opacity ? undefined : ""}>
            {shown}%
          </span>
        </div>
        <Menu.RadioGroup
          ref={strip}
          className="pin-cells"
          aria-label={t("opacity")}
          aria-describedby={readout}
          value={opacity}
          onValueChange={(value) => choose(value as number)}
          onPointerDown={(e) => {
            if (e.button !== 0 || sliding.current !== null) return;
            measured.current = null;
            const value = under(e);
            if (value === null) return;
            sliding.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            setPeek(value);
            choose(value);
          }}
          onPointerMove={(e) => {
            if (sliding.current !== null && sliding.current !== e.pointerId) return;
            const value = under(e);
            if (value === null) return;
            setPeek(value);
            if (sliding.current === e.pointerId) choose(value);
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
          onPointerLeave={() => {
            measured.current = null;
            setPeek(null);
          }}
        >
          {OPACITY_STEPS.map((step) => (
            <Menu.RadioItem
              key={step}
              value={step}
              className="pin-cell"
              aria-label={`${step}%`}
              data-peek={peek === step ? "" : undefined}
              data-home={home === step ? "" : undefined}
              style={{ "--cell-ink": `${step}%` } as CSSProperties}
              onFocus={() => setPeek(step)}
              onBlur={() => setPeek(null)}
            />
          ))}
        </Menu.RadioGroup>
      </div>
    </div>
  );
}
