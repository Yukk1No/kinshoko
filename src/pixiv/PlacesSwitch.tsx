import { ChevronDown } from "kubai-icons-react/line";
import { useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWidth } from "../shell/paneFit";
import { Menu, MenuPopup, MenuRadioItem } from "../ui/Menu";
import { Segmented } from "../ui/Segmented";
import { Tip } from "../ui/Tip";
import { usePixivInspectorContext } from "./PixivInspector";

/** 标题行正中的五个去处（#461 2026-11-18）。 */
export type Place = "following" | "recommended" | "ranking" | "bookmarks" | "artists";

const PLACES: Place[] = ["following", "recommended", "ranking", "bookmarks", "artists"];

/** 收起的程度：五个分段；一个写着眼下去处的下拉按钮；只剩箭头的下拉按钮（名字在悬停提示与无障碍名称里）。 */
type Level = 0 | 1 | 2;

/**
 * 标题行正中的五个去处。标题行放不下五个分段时（最小窗口开着详情面板、200% 界面缩放）收成一个下拉按钮，按钮上是
 * 眼下的去处，点开是五个去处；还放不下就只留箭头。窗口按钮永远不让（#736 截图复核时看到的裁切）。
 *
 * 放不放得下按标题行实际排出来的宽度量：溢出时收一级，记下那一级需要的宽度；标题行宽回这个宽度时放开一级再试。
 * 量与改都在绘制之前，不闪。窗口按钮挪进或挪出详情面板时从头再试。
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
  /** 每收一级时标题行要多宽才放得下上一级（`needs[k]` 是放开到第 k 级要的宽度）。 */
  const [fit, setFit] = useState<{ level: Level; needs: number[]; panelOpen: boolean }>({
    level: 0,
    needs: [],
    panelOpen,
  });
  if (fit.panelOpen !== panelOpen) setFit({ level: 0, needs: [], panelOpen });
  const { level, needs } = fit;
  useLayoutEffect(() => {
    if (!bar || width === 0) return;
    if (level < 2 && bar.scrollWidth > bar.clientWidth + 1) {
      const next = [...needs];
      next[level] = bar.scrollWidth;
      setFit({ level: (level + 1) as Level, needs: next, panelOpen });
    } else if (level > 0 && width >= needs[level - 1]) {
      setFit({ level: (level - 1) as Level, needs, panelOpen });
    }
  }, [bar, width, level, needs, panelOpen]);
  const label = (place: Place) => t(`browse.${place}`);
  if (level > 0)
    return (
      <Menu.Root>
        <Tip label={level === 2 ? label(value) : null}>
          <Menu.Trigger
            className={level === 2 ? "k-icon-btn pw-places-menu" : "k-btn is-quiet pw-places-menu"}
            data-kubai-trigger
            aria-label={t("browse.placesMenu", { place: label(value) })}
          >
            {level === 1 && <span className="k-label">{label(value)}</span>}
            <ChevronDown size={14} strokeWidth={1.75} trigger="parent" />
          </Menu.Trigger>
        </Tip>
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
