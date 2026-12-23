import { Menu } from "@base-ui/react/menu";
import { Expand, LayoutDashboard, Pin } from "kubai-icons-react/line";
import { use, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ImageDetail } from "../bindings/ImageDetail";
import { errorText } from "../ipc/commandError";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { INSPECTOR_WIDTH } from "../shell/InspectorResizer";
import { MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { useOptionalToast } from "../ui/Toast";
import { thumbnailTier } from "../wall/thumbnailTier";
import { GroupList, type GroupPick } from "../wall/WallMenu";
import { type PaletteColor, readPalette } from "./imagePalette";
import { InspectorActionsContext } from "./inspectorActions";

const heroAddress = (libraryId: string, imageId: string) =>
  `${libraryId}/${imageId}/${thumbnailTier(INSPECTOR_WIDTH.initial * window.devicePixelRatio)}`;

/** 主色条：每种颜色一段，宽度是它占的比例，点一下复制色值。 */
function PaletteStrip({ colors }: { colors: PaletteColor[] }) {
  const { t } = useTranslation("inspector");
  const toast = useOptionalToast();
  const copy = (color: string) =>
    navigator.clipboard.writeText(color).then(
      () => toast?.show({ title: t("hero.copied", { color }), tone: "success" }),
      (e) => toast?.error(t("hero.copyFailed", { error: errorText(e) })),
    );
  return (
    <div className="insp-palette" role="group" aria-label={t("hero.palette")}>
      {colors.map(({ hex, share }) => (
        <Tip key={hex} label={t("hero.copyColor", { color: hex })}>
          <button
            type="button"
            aria-label={t("hero.copyColor", { color: hex })}
            style={{ background: hex, flexGrow: share }}
            onClick={() => void copy(hex)}
          />
        </Tip>
      ))}
    </div>
  );
}

/** 面板最上面的图和它的主色。查看器开着时只留主色条。读不到缩略图时整块不出现。 */
export function ImageHero({ libraryId, detail }: { libraryId: string; detail: ImageDetail }) {
  const { t } = useTranslation("inspector");
  const actions = use(InspectorActionsContext);
  const [colors, setColors] = useState<PaletteColor[]>([]);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const image = (
    <img
      src={thumbnailUrl(heroAddress(libraryId, detail.id))}
      crossOrigin="anonymous"
      alt={detail.originalName}
      draggable={false}
      hidden={actions?.viewing}
      style={{ aspectRatio: `${detail.width} / ${detail.height}` }}
      onLoad={(e) => setColors(readPalette(e.currentTarget))}
      onError={() => setFailed(true)}
    />
  );
  return (
    <div className="insp-hero" data-viewing={actions?.viewing || undefined}>
      {actions && !actions.viewing ? (
        <button
          type="button"
          className="insp-hero-open"
          aria-label={t("hero.open")}
          onClick={() => actions.wall.open({ ...actions.card, libraryId, imageId: detail.id })}
          data-kubai-trigger
        >
          {image}
          <span className="insp-hero-mark" aria-hidden="true">
            <Expand size={16} trigger="parent" strokeWidth={1.75} />
          </span>
        </button>
      ) : (
        image
      )}
      {colors.length > 0 && <PaletteStrip colors={colors} />}
    </div>
  );
}

/** 看着这张图最常做的两件事：钉住，加入参考组。回收站里的图不能做。 */
export function ImageHeroActions({ libraryId, detail }: { libraryId: string; detail: ImageDetail }) {
  const { t } = useTranslation("wall");
  const actions = use(InspectorActionsContext);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  if (!actions || detail.deletedAt !== null) return null;
  const card = { ...actions.card, libraryId, imageId: detail.id };
  // 钉图出现在窗口中间：按钮在右边，钉在指针处会盖住面板。
  const point = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  // 选择浮层开在按钮下面；图仍钉在窗口中间。
  const pickGroup = (pick: GroupPick) => {
    const button = addButton.current?.getBoundingClientRect();
    setAdding(false);
    actions.onPickGroup(button ? { ...pick, point: { x: button.left, y: button.bottom + 6 } } : pick);
  };
  return (
    <div className="insp-do">
      <button
        type="button"
        className="k-btn is-primary"
        onClick={() => actions.wall.pin([card], point)}
        data-kubai-trigger
      >
        <Pin size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        <span className="k-label">{t("menu.pin")}</span>
      </button>
      <Menu.Root modal={false} open={adding} onOpenChange={setAdding}>
        <Menu.Trigger ref={addButton} className="k-btn" data-kubai-trigger>
          <LayoutDashboard size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          <span className="k-label">{t("menu.addToGroup")}</span>
        </Menu.Trigger>
        <MenuPopup width={220} align="end" label={t("menu.addToGroup")}>
          <GroupList actions={actions.wall} cards={[card]} point={point} onPickGroup={pickGroup} />
        </MenuPopup>
      </Menu.Root>
    </div>
  );
}
