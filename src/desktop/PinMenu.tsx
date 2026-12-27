import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Copy,
  Eye,
  ExternalLink,
  Lock,
  Move,
  PanelRightClose,
  Scan,
  XSmall,
} from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { MenuCheckboxItem, MenuItem, MenuSeparator, MenuTip, PointerMenu } from "../ui/Menu";
import type { PinMenu } from "../bindings/PinMenu";
import type { PinMenuOpen } from "../bindings/PinMenuOpen";
import { closeDesktopMenu, desktopMenuShown, pinMenuAction, showPinNotice, type PinMenuAction } from "../ipc";
import { useDesktopMenu } from "./desktopMirrors";
import { pinNoticeText } from "./pinNotice";
import { keepsMenuOpen, PinMenuQueue } from "./pinMenuQueue";
import { moveInPinMenu, PinMenuSlot } from "./PinMenuSlot";
import { describeCommandError, errorText } from "../ipc/commandError";

const icon = (Icon: typeof XSmall) => <Icon size={14} strokeWidth={1.75} trigger="parent" />;

/**
 * 桌面钉图的右键菜单内容（#102 “右键菜单”表的“桌面钉图”一行）。顶部一道凹槽放看着钉图反复调的翻转、旋转与
 * 透明度（`PinMenuSlot`），做完菜单不收；下面的列表是原始大小、锁定，截图钉图的收藏与复制，资料库钉图的显示遮蔽图，
 * 在 Kinshoko 中打开、整组移动、收起钉图，最后单独隔开的一行是关闭钉图，这些做完就收起菜单。
 * 快捷键提示与钉图窗口的按键一致。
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
  return (
    // 只接住方向键，不占版面；读屏不用知道有这一层。
    <div className="pin-menu" role="presentation" onKeyDown={moveInPinMenu}>
      <PinMenuSlot menu={menu} act={act} />
      <MenuItem icon={icon(Scan)} disabled={menu.locked || menu.actualSize} onClick={() => act("actualSize")}>
        {t("actualSize")}
      </MenuItem>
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
      {/* 截图钉图多一行收藏，中间在这里分开；资料库钉图的复制与打开在一组，不能用时原因合写成一行。 */}
      {menu.capture && <MenuSeparator />}
      <MenuItem
        icon={icon(ExternalLink)}
        disabled={menu.copyBlocked}
        reason={menu.copyBlocked ? describeCommandError({ code: "pinVeiledNoOpen" }) : undefined}
        onClick={() => act("openInKinshoko")}
      >
        {t("openInKinshoko")}
      </MenuItem>
      {menu.copyBlocked && !menu.veiled && <MenuTip>{t("copyAndOpenBlocked")}</MenuTip>}
      {!menu.capture && menu.veiled && (
        <MenuItem icon={icon(Eye)} onClick={() => act("reveal")}>
          {t("revealVeiled")}
        </MenuItem>
      )}
      {!menu.capture && <MenuSeparator />}
      {/* 整组移动（#198）：下一次拖动时桌面上的钉图一起动，给不方便按 Alt 的笔和触摸用。 */}
      <MenuItem icon={icon(Move)} kbd="Alt" onClick={() => act("groupMove")}>
        {t("groupMove")}
      </MenuItem>
      <MenuItem icon={icon(PanelRightClose)} onClick={() => act("edgeHide")}>
        {t("edgeHide")}
      </MenuItem>
      <MenuSeparator />
      {/* 与上一行多隔开一截（capture.css），免得想点别的项时误关。 */}
      <MenuItem className="pin-close" icon={icon(XSmall)} kbd="Esc" onClick={() => act("close")}>
        {t("close")}
      </MenuItem>
    </div>
  );
}

/** 指针在页面里的位置（CSS 像素）：应用壳给的是相对菜单窗口的物理像素。 */
export function menuAnchor(open: PinMenuOpen, dpr: number): { x: number; y: number } {
  const scale = dpr > 0 ? dpr : 1;
  return { x: open.surface.x / scale, y: open.surface.y / scale };
}

/** 在钉图上提示一句话。 */
function tellPin(pin: string, text: string) {
  // 忽略失败：命令本身不会失败，只在钉图已经关掉时被拒，那时没有地方提示。
  void showPinNotice(pin, text).catch(() => {});
}

/** 做菜单里的一项；结果的提示与命令错误都显示在钉图上。 */
const doPinAction = (pin: string, action: PinMenuAction, generation: number) =>
  pinMenuAction(pin, action, generation).then(
    (notice) => notice && tellPin(pin, pinNoticeText(notice)),
    (reason) => tellPin(pin, errorText(reason)),
  );

/**
 * 钉图菜单窗口（`?view=desktop-menu`）：一个置顶、无边框、透明的窗口，盖住指针所在的显示器（让出最下面一行，#230）。
 * 钉图窗口小且透明，菜单不在钉图里渲染，而在这里从指针处弹出（`PointerMenu`）；Base UI 的碰撞规则让菜单留在窗口
 * （即这台显示器）之内。Esc、点外部、窗口失去焦点都关闭菜单；选中列表里的一项后由应用壳先收起菜单窗口再做这件事，
 * 顶部凹槽里的动作做完菜单留着（`keepsMenuOpen`）。提示显示在钉图上。窗口用完只隐藏，下次右键直接复用。
 */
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
  const queue = useRef<{ generation: number; queue: PinMenuQueue } | null>(null);
  /** 这一次菜单的动作队列。 */
  const queueOf = useCallback(({ generation, menu: { pin } }: PinMenuOpen) => {
    if (queue.current?.generation !== generation) {
      const send = (action: PinMenuAction) => doPinAction(pin, action, generation);
      queue.current = { generation, queue: new PinMenuQueue(send) };
    }
    return queue.current.queue;
  }, []);

  const dismiss = useCallback(() => {
    const now = current.current;
    if (!now || handled.current === now.generation) return;
    handled.current = now.generation;
    setClosedGeneration(now.generation);
    // 忽略失败：页面已停止续期，即使关闭 IPC 断开，原生端也会超时收回菜单。
    queueOf(now).finish(() => void closeDesktopMenu(now.generation).catch(() => {}));
  }, [queueOf]);
  const act = useCallback(
    (action: PinMenuAction) => {
      const now = current.current;
      if (!now || handled.current === now.generation) return;
      if (keepsMenuOpen(action)) {
        queueOf(now).push(action);
        return;
      }
      handled.current = now.generation;
      setClosedGeneration(now.generation);
      queueOf(now).finish(() => void doPinAction(now.menu.pin, action, now.generation));
    },
    [queueOf],
  );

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
    const { generation } = open;
    const controller = new AbortController();
    let timer: number | undefined;
    // 只在上一条回执成功后续期。页面卡住、IPC 断开或关闭时都停止续期。
    const active = () =>
      !controller.signal.aborted && current.current?.generation === generation && handled.current !== generation;
    const acknowledge = () => {
      if (!active()) return;
      void desktopMenuShown(generation).then(
        () => {
          if (active()) timer = window.setTimeout(acknowledge, 2000);
        },
        () => {
          if (active()) dismiss();
        },
      );
    };
    const frame = requestAnimationFrame(acknowledge);
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [open, dismiss]);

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
