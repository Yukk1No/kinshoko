import { useCallback, useEffect, useRef, useState } from "react";
// lucide 1.x 的 FlipHorizontal2 指中线是横的，画的是上下翻转；这里按图形的名字取。
import { TrianglesCenterlineDashedHorizontal, TrianglesCenterlineDashedVertical } from "lucide-react";
import {
  BookmarkPlus,
  Copy,
  Eye,
  ExternalLink,
  Lock,
  Move,
  PanelRightClose,
  RotateCcw,
  RotateCw,
  Scan,
  SunDim,
  XSmall,
} from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuRadioItem,
  MenuSeparator,
  MenuSubmenu,
  MenuTip,
  PointerMenu,
} from "../ui/Menu";
import type { PinMenu } from "../bindings/PinMenu";
import type { PinMenuOpen } from "../bindings/PinMenuOpen";
import { closeDesktopMenu, desktopMenuShown, pinMenuAction, showPinNotice, type PinMenuAction } from "../ipc";
import { useDesktopMenu } from "./desktopMirrors";
import { pinNoticeText } from "./pinNotice";
import { describeCommandError, errorText } from "../ipc/commandError";

/** 透明度子菜单的几档（百分比），与原生菜单相同。Ctrl+滚轮可以调到中间的值。 */
export const OPACITY_STEPS = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10];

const icon = (Icon: typeof XSmall) => <Icon size={14} strokeWidth={1.75} trigger="parent" />;
const lucideIcon = (Icon: typeof TrianglesCenterlineDashedVertical) => <Icon size={14} />;

/**
 * 桌面钉图的右键菜单内容（#102 “右键菜单”表的“桌面钉图”一行）：原生菜单的各项逐项保留——翻转、旋转、
 * 原始大小、透明度、锁定，截图钉图的收藏与复制，资料库钉图的显示遮蔽图——再加上在 Kinshoko 中打开、
 * 贴边隐藏与关闭钉图。快捷键提示与钉图窗口的按键一致。
 */
export function PinMenuItems({
  menu,
  act,
  dismiss = () => {},
}: {
  menu: PinMenu;
  act: (action: PinMenuAction) => void;
  dismiss?: () => void;
}) {
  const { t } = useTranslation("desktop", { keyPrefix: "pinMenu" });
  // 点了遮蔽钉图上的小圆锁：只问这一句。
  if (menu.confirmReveal)
    return (
      <>
        <MenuTip>{t("confirmReveal")}</MenuTip>
        <MenuItem icon={icon(Eye)} onClick={() => act("reveal")}>
          {t("reveal")}
        </MenuItem>
        <MenuItem icon={icon(XSmall)} onClick={dismiss}>
          {t("cancel")}
        </MenuItem>
      </>
    );
  const opacity = OPACITY_STEPS.includes(menu.opacity) ? menu.opacity : null;
  return (
    <>
      <MenuItem icon={lucideIcon(TrianglesCenterlineDashedVertical)} kbd="H" onClick={() => act("flipH")}>
        {t("flipH")}
      </MenuItem>
      <MenuItem icon={lucideIcon(TrianglesCenterlineDashedHorizontal)} kbd="V" onClick={() => act("flipV")}>
        {t("flipV")}
      </MenuItem>
      <MenuItem icon={icon(RotateCw)} kbd="R" onClick={() => act("rotateCw")}>
        {t("rotateCw")}
      </MenuItem>
      <MenuItem icon={icon(RotateCcw)} kbd="Shift R" onClick={() => act("rotateCcw")}>
        {t("rotateCcw")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={icon(Scan)} disabled={menu.locked || menu.actualSize} onClick={() => act("actualSize")}>
        {t("actualSize")}
      </MenuItem>
      <MenuSubmenu icon={icon(SunDim)} label={t("opacity")} meta={`${menu.opacity}%`} popupLabel={t("opacity")}>
        <Menu.RadioGroup value={opacity} onValueChange={(value) => act(`opacity:${value as number}`)}>
          {OPACITY_STEPS.map((p) => (
            <MenuRadioItem key={p} value={p}>
              {p}%
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuSubmenu>
      <MenuCheckboxItem icon={icon(Lock)} checked={menu.locked} onCheckedChange={() => act("lock")}>
        {t("lock")}
      </MenuCheckboxItem>
      <MenuSeparator />
      {menu.capture && (
        <MenuItem
          icon={icon(BookmarkPlus)}
          disabled={!menu.canCollect}
          reason={menu.canCollect ? undefined : describeCommandError({ code: "noLibrary" })}
          onClick={() => act("collect")}
        >
          {t("collect")}
        </MenuItem>
      )}
      <MenuItem
        icon={icon(Copy)}
        disabled={menu.copyBlocked}
        reason={menu.copyBlocked ? describeCommandError({ code: "pinVeiledNoCopy" }) : undefined}
        onClick={() => act("copy")}
      >
        {t("copy")}
      </MenuItem>
      {menu.copyBlocked && !menu.veiled && <MenuTip>{describeCommandError({ code: "pinVeiledNoCopy" })}</MenuTip>}
      {!menu.capture && menu.veiled && (
        <MenuItem icon={icon(Eye)} onClick={() => act("reveal")}>
          {t("revealVeiled")}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        icon={icon(ExternalLink)}
        disabled={menu.copyBlocked}
        reason={menu.copyBlocked ? describeCommandError({ code: "pinVeiledNoOpen" }) : undefined}
        onClick={() => act("openInKinshoko")}
      >
        {t("openInKinshoko")}
      </MenuItem>
      {menu.copyBlocked && !menu.veiled && <MenuTip>{describeCommandError({ code: "pinVeiledNoOpen" })}</MenuTip>}
      {/* 整组移动（#198）：下一次拖动时桌面上的钉图一起动，给不方便按 Alt 的笔和触摸用。 */}
      <MenuItem icon={icon(Move)} kbd="Alt" onClick={() => act("groupMove")}>
        {t("groupMove")}
      </MenuItem>
      <MenuItem icon={icon(PanelRightClose)} onClick={() => act("edgeHide")}>
        {t("edgeHide")}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={icon(XSmall)} kbd="Esc" onClick={() => act("close")}>
        {t("close")}
      </MenuItem>
    </>
  );
}

/** 指针在页面里的位置（CSS 像素）：应用壳给的是相对菜单窗口的物理像素。 */
export function menuAnchor(open: PinMenuOpen, dpr: number): { x: number; y: number } {
  const scale = dpr > 0 ? dpr : 1;
  return { x: open.surface.x / scale, y: open.surface.y / scale };
}

/**
 * 钉图菜单窗口（`?view=desktop-menu`）：一个置顶、无边框、透明的窗口，盖住指针所在的显示器（让出最下面一行，#230）。
 * 钉图窗口小且透明，菜单不在钉图里渲染，而在这里从指针处弹出（`PointerMenu`，主菜单与子菜单作为整体开关）；
 * Base UI 的碰撞规则让菜单与子菜单留在窗口（即这台显示器）之内。Esc、点外部、窗口失去焦点都关闭菜单；选中一项后由应用壳先收起
 * 菜单窗口再做这件事，提示显示在钉图上。窗口用完只隐藏，下次右键直接复用。
 */
/** 在钉图上提示一句话。 */
function tellPin(pin: string, text: string) {
  // 忽略失败：命令本身不会失败，只在钉图已经关掉时被拒，那时没有地方提示。
  void showPinNotice(pin, text).catch(() => {});
}

export function DesktopMenuView() {
  const { t } = useTranslation("desktop", { keyPrefix: "pinMenu" });
  const pushed = useDesktopMenu().value?.open ?? null;
  const [closedGeneration, setClosedGeneration] = useState<number | null>(null);
  const open = pushed && pushed.generation !== closedGeneration ? pushed : null;
  const [dpr, setDpr] = useState(() => window.devicePixelRatio);
  /** 已经处理过（选中或关闭）的那一次菜单，免得关闭时再发一次。 */
  const handled = useRef<number | null>(null);
  const current = useRef<PinMenuOpen | null>(null);
  current.current = open;

  const dismiss = useCallback(() => {
    const now = current.current;
    if (!now || handled.current === now.generation) return;
    handled.current = now.generation;
    setClosedGeneration(now.generation);
    // 忽略失败：命令本身不会失败，只在菜单窗口已经关掉时被拒；界面已经收起菜单。
    void closeDesktopMenu(now.generation).catch(() => {});
  }, []);
  const act = useCallback((action: PinMenuAction) => {
    const now = current.current;
    if (!now || handled.current === now.generation) return;
    handled.current = now.generation;
    setClosedGeneration(now.generation);
    const pin = now.menu.pin;
    // 动作提示与命令错误都显示在钉图上。
    void pinMenuAction(pin, action, now.generation).then(
      (notice) => notice && tellPin(pin, pinNoticeText(notice)),
      (reason) => tellPin(pin, errorText(reason)),
    );
  }, []);

  useEffect(() => {
    const onResize = () => setDpr(window.devicePixelRatio);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", dismiss);
    };
  }, [dismiss]);

  // 菜单画好后才显示窗口并拿焦点，免得先闪一下空窗口。
  useEffect(() => {
    if (!open) return;
    // 忽略失败：命令本身不会失败，只在菜单窗口已经关掉时被拒。
    const frame = requestAnimationFrame(() => void desktopMenuShown(open.generation).catch(() => {}));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <>
      {/* 点在菜单外（同一台显示器上）就关闭；别的显示器上的点击经窗口失去焦点关闭。 */}
      <div
        className="desktop-menu-backdrop"
        onPointerDown={dismiss}
        onContextMenu={(e) => {
          e.preventDefault();
          dismiss();
        }}
      />
      {open && (
        <PointerMenu key={open.generation} point={menuAnchor(open, dpr)} label={t("label")} onClose={dismiss}>
          <PinMenuItems menu={open.menu} act={act} dismiss={dismiss} />
        </PointerMenu>
      )}
    </>
  );
}
