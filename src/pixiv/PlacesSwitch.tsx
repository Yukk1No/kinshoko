import { ChevronDown } from "kubai-icons-react/line";
import { useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWidth } from "../shell/paneFit";
import { Menu, MenuPopup, MenuRadioItem } from "../ui/Menu";
import { Segmented } from "../ui/Segmented";
import { usePixivInspectorContext } from "./PixivInspector";

/** 标题行正中的五个去处（#461 2026-11-18）。 */
export type Place = "following" | "recommended" | "ranking" | "bookmarks" | "artists";

const PLACES: Place[] = ["following", "recommended", "ranking", "bookmarks", "artists"];

/**
 * 标题行正中的五个去处。标题行放不下五个分段时（最小窗口开着详情面板、200% 界面缩放）收成一个下拉按钮，按钮上是
 * 眼下的去处，点开是五个去处；窗口按钮永远不让（#736 截图复核时看到的裁切）。
 *
 * 放不放得下按标题行实际排出来的宽度量：排满溢出时收起，记下当时需要的宽度；标题行宽回这个宽度时再展开试一次。
 * 量与改都在绘制之前，不闪。窗口按钮挪进或挪出详情面板时重新试。
 */
export function PlacesSwitch({
  bar,
  value,
  onChange,
}: {
  /** 标题行（量它是否溢出）。 */
  bar: HTMLElement | null;
  value: Place;
  onChange: (place: Place) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const width = useWidth(bar);
  const panelOpen = usePixivInspectorContext()?.open ?? false;
  /** 收起时：标题行要多宽才放得下五个分段；展开着为 null。 */
  const [need, setNeed] = useState<{ width: number; panelOpen: boolean } | null>(null);
  if (need && need.panelOpen !== panelOpen) setNeed(null);
  useLayoutEffect(() => {
    if (!bar || width === 0) return;
    if (need === null) {
      if (bar.scrollWidth > bar.clientWidth + 1) setNeed({ width: bar.scrollWidth, panelOpen });
    } else if (width >= need.width) setNeed(null);
  }, [bar, width, need, panelOpen]);
  const label = (place: Place) => t(`browse.${place}`);
  if (need)
    return (
      <Menu.Root>
        <Menu.Trigger className="k-btn is-quiet pw-places-menu" data-kubai-trigger aria-label={t("browse.tabs")}>
          <span className="k-label">{label(value)}</span>
          <ChevronDown size={14} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup label={t("browse.tabs")} align="center" width={160}>
          <Menu.RadioGroup value={value} onValueChange={(next) => onChange(next as Place)}>
            {PLACES.map((place) => (
              <MenuRadioItem key={place} value={place}>
                {label(place)}
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuPopup>
      </Menu.Root>
    );
  return (
    <Segmented<Place>
      className="pw-places"
      label={t("browse.tabs")}
      value={value}
      onChange={onChange}
      options={PLACES.map((place) => ({ value: place, label: label(place) }))}
    />
  );
}
