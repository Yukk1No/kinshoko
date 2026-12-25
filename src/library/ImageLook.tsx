import { Menu } from "@base-ui/react/menu";
import { Copy, LayoutDashboard, Pin } from "kubai-icons-react/line";
import { type ReactNode, use, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ImageDetail } from "../bindings/ImageDetail";
import { errorText } from "../ipc/commandError";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { INSPECTOR_WIDTH } from "../shell/InspectorResizer";
import { InspectorSize } from "../shell/InspectorSize";
import { MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { useOptionalToast } from "../ui/Toast";
import { thumbnailTier } from "../wall/thumbnailTier";
import { GroupList, type GroupPick } from "../wall/WallMenu";
import type { PaletteColor } from "./imagePalette";
import { InspectorActionsContext } from "./inspectorActions";
import { ColorStroke } from "./stroke/ColorStroke";
import { arrange } from "./stroke/scene";
import { usePalette } from "./usePalette";

/** 标题行尾的两个图标按钮：钉住，加入参考组。查看器自己有钉图按钮，那时只留加入参考组；回收站里的图都不能做。 */
export function ImageActions({ libraryId, detail }: { libraryId: string; detail: ImageDetail }) {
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
    <div className="insp-acts">
      {!actions.viewing && (
        <Tip label={t("menu.pin")}>
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("menu.pin")}
            onClick={() => actions.wall.pin([card], point)}
            data-kubai-trigger
          >
            <Pin size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      )}
      <Menu.Root modal={false} open={adding} onOpenChange={setAdding}>
        <Tip label={t("menu.addToGroup")}>
          <Menu.Trigger ref={addButton} className="k-icon-btn" aria-label={t("menu.addToGroup")} data-kubai-trigger>
            <LayoutDashboard size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </Menu.Trigger>
        </Tip>
        <MenuPopup width={220} align="end" label={t("menu.addToGroup")}>
          <GroupList actions={actions.wall} cards={[card]} point={point} onPickGroup={pickGroup} />
        </MenuPopup>
      </Menu.Root>
    </div>
  );
}

/** 图库里一张图的画幅与配色，颜色从它的缩略图里读。 */
export function ImageLook({ libraryId, detail }: { libraryId: string; detail: ImageDetail }) {
  const tier = thumbnailTier(INSPECTOR_WIDTH.initial * window.devicePixelRatio);
  const palette = usePalette(`${libraryId}/${detail.id}/${tier}`, thumbnailUrl);
  return <PictureLook imageId={detail.id} width={detail.width} height={detail.height} palette={palette} />;
}

/**
 * 画幅与配色（“标本卡”的一笔色卡），图库单图与订阅作品共用：一行尺寸，下面一笔颜料（`ColorStroke`）。每种颜色是一个按钮，
 * 悬停或聚焦时色值与占比写在尺寸行的空处，点一下复制；行尾复制整组。读不到颜色时只有尺寸。
 * `paging` 是订阅作品有几页或第几页：平时写在尺寸行的空处，看颜色时让给色值。
 */
export function PictureLook({
  imageId,
  width,
  height,
  estimated,
  palette,
  paging,
}: {
  imageId: string;
  width?: number;
  height?: number;
  estimated?: boolean;
  palette: PaletteColor[] | null;
  paging?: ReactNode;
}) {
  const { t } = useTranslation("inspector");
  const toast = useOptionalToast();
  const colors = useMemo(() => arrange(palette ?? []), [palette]);
  const [active, setActive] = useState(-1);
  const shown: PaletteColor | undefined = colors[active];
  const copy = (text: string, title: string) =>
    void navigator.clipboard.writeText(text).then(
      () => toast?.show({ title, tone: "success" }),
      (e) => toast?.error(t("hero.copyFailed", { error: errorText(e) })),
    );
  const copyAll = () =>
    copy((palette ?? []).map(({ hex }) => hex.toUpperCase()).join(" "), t("hero.copiedAll", { count: colors.length }));

  return (
    <>
      <InspectorSize width={width} height={height} estimated={estimated}>
        <span className="insp-reading" aria-hidden={shown || !paging ? "true" : undefined}>
          {shown ? (
            <>
              <b>{shown.hex.toUpperCase()}</b>
              <span>{Math.round(shown.share * 100)}%</span>
            </>
          ) : (
            paging && <span className="pw-insp-paging">{paging}</span>
          )}
        </span>
        {colors.length > 0 && (
          <Tip label={t("hero.copyAll")}>
            <button
              type="button"
              className="k-icon-btn is-sm"
              aria-label={t("hero.copyAll")}
              onClick={copyAll}
              data-kubai-trigger
            >
              <Copy size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </button>
          </Tip>
        )}
      </InspectorSize>
      {(palette === null || colors.length > 0) && (
        <ColorStroke
          key={imageId}
          imageId={imageId}
          colors={colors}
          loading={palette === null}
          active={active}
          onActive={setActive}
          onCopy={(color) => copy(color, t("hero.copied", { color }))}
        />
      )}
    </>
  );
}
