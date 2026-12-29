import { Menu } from "@base-ui/react/menu";
import { Check, Contrast, Copy, LayoutDashboard, Pin } from "kubai-icons-react/line";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ColorFind, ColorFindContext } from "../colors/colorFind";
import { FindReading, FindRow } from "../colors/FindRow";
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
import { lightness } from "./stroke/lightness";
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
  return (
    <PictureLook
      key={detail.id}
      imageId={detail.id}
      width={detail.width}
      height={detail.height}
      palette={palette}
      find={use(ColorFindContext)}
    />
  );
}

/** 从这么长起，页数是“第 1 页，共 12 页”这一种，窄面板里要的地方多；“12 页”不到。 */
const LONG_PAGING = 10;

/** “已复制”留在尺寸行里多久。 */
export const COPIED_FOR = 1200;

/**
 * 刚复制了什么。写在尺寸行里，过一会儿自己收回；`text` 是读屏读的整句。
 * 剪贴板写得有快有慢，只认最后点的那一次。
 */
function useCopied() {
  const [copied, setCopied] = useState<{ text: string; hex?: string } | null>(null);
  const timer = useRef(0);
  const last = useRef(0);
  useEffect(
    () => () => {
      last.current = -1;
      window.clearTimeout(timer.current);
    },
    [],
  );
  /** 写完时返回这次复制是否仍有效，读数和失败提示共用一次判定。 */
  const begin = () => {
    const turn = ++last.current;
    return (now: { text: string; hex?: string } | null) => {
      if (turn !== last.current) return false;
      window.clearTimeout(timer.current);
      setCopied(now);
      if (now) timer.current = window.setTimeout(() => setCopied(null), COPIED_FOR);
      return true;
    };
  };
  return [copied, begin] as const;
}

/**
 * 画幅与配色（“标本卡”的一笔色卡），图库单图与订阅作品共用：一行尺寸，下面一笔颜料（`ColorStroke`）。每种颜色是一个按钮，
 * 悬停或聚焦时色值与占比写在尺寸行的空处，点一下复制，“已复制”写在色值旁边；行尾是看明度和复制整组。读不到颜色时只有尺寸。
 * `find` 是图库里的图才有的找同色：颜料下面多一行张数。
 * `paging` 是订阅作品有几页或第几页：平时写在尺寸行的空处，看颜色时让给色值。
 * 调用处按图片给 `key`：换一张图就回到平常的颜色，也不留上一张的“已复制”。
 */
export function PictureLook({
  imageId,
  width,
  height,
  estimated,
  palette,
  paging,
  find,
}: {
  imageId: string;
  width?: number;
  height?: number;
  estimated?: boolean;
  palette: PaletteColor[] | null;
  paging?: string | false;
  find?: ColorFind | null;
}) {
  const { t } = useTranslation("inspector");
  const toast = useOptionalToast();
  const colors = useMemo(() => arrange(palette ?? []), [palette]);
  const [active, setActive] = useState(-1);
  /** 指着下面索引的第几格。 */
  const [hot, setHot] = useState(-1);
  const [values, setValues] = useState(false);
  const [copied, beginCopy] = useCopied();
  const looking: PaletteColor | undefined = colors[active];
  const hex = looking?.hex.toUpperCase() ?? copied?.hex;
  // 复制完又去看别的颜色，就写那一种的读数。
  const done = copied !== null && (!looking || copied.hex === hex);
  const copy = (written: string, text: string, color?: string) => {
    const finish = beginCopy();
    void navigator.clipboard.writeText(written).then(
      () => finish({ text, hex: color }),
      (e) => {
        if (finish(null)) toast?.error(t("hero.copyFailed", { error: errorText(e) }));
      },
    );
  };
  const copyAll = () =>
    copy((palette ?? []).map(({ hex }) => hex.toUpperCase()).join(" "), t("hero.copiedAll", { count: colors.length }));
  // 指着索引时尺寸行写张数；刚复制完的那一会儿先写“已复制”。
  const counting = find && !copied && !looking && colors[hot] ? find : null;
  const reading = Boolean(looking || copied || counting);

  return (
    <>
      <InspectorSize width={width} height={height} estimated={estimated}>
        <span
          className={counting ? "insp-reading is-find" : "insp-reading"}
          data-reading={reading || undefined}
          aria-hidden={reading || !paging ? "true" : undefined}
        >
          {done ? (
            <span className="insp-copied">
              <Check size={12} aria-hidden="true" trigger="none" strokeWidth={2} />
              <span>{t("hero.copiedShort")}</span>
            </span>
          ) : (
            looking && (
              <span className="insp-amount">
                {values
                  ? t("hero.value", { value: Math.round(lightness(looking.hex)) })
                  : `${Math.round(looking.share * 100)}%`}
              </span>
            )
          )}
          {hex && <b>{hex}</b>}
          {counting && <FindReading find={counting} colors={colors} hot={hot} />}
          {!reading && paging && (
            <span className="pw-insp-paging" data-long={paging.length >= LONG_PAGING || undefined}>
              {paging}
            </span>
          )}
        </span>
        {colors.length > 0 && (
          <Tip label={t("hero.values")}>
            <button
              type="button"
              className="k-icon-btn is-sm insp-values"
              aria-label={t("hero.values")}
              aria-pressed={values}
              onClick={() => setValues((on) => !on)}
              data-kubai-trigger
            >
              <Contrast size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </button>
          </Tip>
        )}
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
        <span className="sr-only" role="status">
          {copied?.text}
        </span>
      </InspectorSize>
      {(palette === null || colors.length > 0) && (
        <ColorStroke
          imageId={imageId}
          colors={colors}
          loading={palette === null}
          active={active >= 0 ? active : hot}
          values={values}
          onActive={setActive}
          onCopy={(color) => copy(color, t("hero.copied", { color }), color)}
          below={
            find ? (hits) => <FindRow find={find} colors={colors} hits={hits} hot={hot} onHot={setHot} /> : undefined
          }
        />
      )}
    </>
  );
}
