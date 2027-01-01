// 教程画面里的 Kinshoko 小窗：图标轨、侧栏、查找框和图片墙，尺寸缩小，样子照正式界面（令牌与图标同一套）。
import { useMemo, useRef, useState } from "react";
import { FolderSearch, Image as ImageIcon, LayoutDashboard, Palette, Pin, Search, Settings, XSmall } from "kubai-icons-react/line";
import { BrandMark } from "../../../src/ui/BrandMark";
import { RailImagesIcon, RailViewfinderIcon } from "../../../src/shell/RailIcons";
import { artUrl, SAMPLES, type Sample } from "./state";

export const WINDOW = { w: 640, h: 484 };
const WALL = { x: 190, y: 49, w: 450, pad: 8, gap: 6 };
/** 查找框下面先给出的几个标签。 */
const QUICK = ["猫", "看书", "提灯", "雨天", "龙"];
const countOf = (tag: string, within: Sample[]) => within.filter(({ tags }) => tags.includes(tag)).length;

export type Box = { left: number; top: number; width: number; height: number };
function masonry(shown: Sample[]): Map<string, Box> {
  const columns = shown.length <= 4 ? 2 : 3;
  const width = (WALL.w - WALL.pad * 2 - WALL.gap * (columns - 1)) / columns;
  const bottoms = Array.from({ length: columns }, () => WALL.pad);
  return new Map(
    shown.map(({ id, w, h }) => {
      const column = bottoms.indexOf(Math.min(...bottoms));
      const height = Math.min((width * h) / w, width * 1.5);
      const box = { left: WALL.pad + column * (width + WALL.gap), top: bottoms[column], width, height };
      bottoms[column] += height + WALL.gap;
      return [id, box];
    }),
  );
}

export function MiniLibrary({
  arrived,
  filters,
  onFilter,
  searching,
  saved,
  saving,
  onCount,
  onSave,
  selected,
  onSelect,
  onPin,
  marks,
  name,
  samples = SAMPLES,
  onClose,
}: {
  /** 已经导入了几张。 */
  arrived: number;
  filters: string[];
  onFilter: (tags: string[]) => void;
  /** 查找框的候选开着。 */
  searching: boolean;
  saved: boolean;
  saving: boolean;
  onCount?: () => void;
  onSave?: () => void;
  selected: string | null;
  onSelect?: (id: string) => void;
  onPin?: (id: string) => void;
  /** 刚加上的标签，浮在几张图上。 */
  marks: boolean;
  name: string;
  /** 缺省是示例图；画师自己拖进来的图也从这里给（只在内存里）。 */
  samples?: Sample[];
  onClose?: () => void;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const here = samples.slice(0, arrived);
  const shown = useMemo(
    () => samples.slice(0, arrived).filter(({ tags }) => filters.every((tag) => tags.includes(tag))),
    [samples, arrived, filters],
  );
  const boxes = useMemo(() => masonry(shown), [shown]);
  const options = (text ? [...new Set(SAMPLES.flatMap(({ tags }) => tags))].filter((tag) => tag.includes(text)) : QUICK).filter(
    (tag) => !filters.includes(tag) && countOf(tag, shown) > 0,
  );
  const add = (tag: string) => {
    setText("");
    onFilter([...filters, tag]);
    input.current?.focus({ preventScroll: true });
  };
  return (
    <div className="g-lib">
      <nav className="g-lib-rail" aria-hidden="true">
        <BrandMark size={24} />
        <span className="is-on">
          <RailImagesIcon size={17} strokeWidth={1.75} />
        </span>
        <LayoutDashboard size={17} strokeWidth={1.75} trigger="none" />
        <RailViewfinderIcon size={17} strokeWidth={1.75} />
        <i />
        <Settings size={17} strokeWidth={1.75} trigger="none" />
      </nav>
      <aside className="g-lib-side">
        <b>图库</b>
        <p className={saved ? "" : "is-on"}>
          <ImageIcon size={13} strokeWidth={1.75} trigger="none" />
          全部图片<em>{arrived || ""}</em>
        </p>
        <p className="is-library">
          <span className="k-name">{name}</span>
          <em>{arrived || ""}</em>
        </p>
        {saved && (
          <p className="is-smart is-on" data-target="saved">
            <FolderSearch size={13} strokeWidth={1.75} trigger="none" />
            {filters.join(" ")}
            <em>{shown.length}</em>
          </p>
        )}
      </aside>
      <div className="g-lib-main">
        <header>
          <div className="g-lib-search" onPointerDown={(e) => e.target !== input.current && e.preventDefault()}>
            <Search size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            {filters.map((tag) => (
              <span key={tag} className="k-token is-26 is-condition">
                {tag}
              </span>
            ))}
            <input
              ref={input}
              value={text}
              disabled={!searching}
              aria-label="查找标签或文字"
              placeholder={filters.length ? "" : "查找标签或文字"}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter" && options[0]) add(options[0]);
                if (e.key === "Backspace" && !text && filters.length) onFilter(filters.slice(0, -1));
              }}
            />
            {filters.length > 0 && searching && (
              <button type="button" className="g-lib-tool" aria-label="清除条件" onClick={() => onFilter([])}>
                <XSmall size={13} strokeWidth={2} trigger="none" />
              </button>
            )}
            {filters.length > 0 && (
              <button
                type="button"
                className="g-lib-count"
                data-target="count"
                data-open={saving || undefined}
                disabled={!onCount}
                onClick={onCount}
              >
                <FolderSearch size={13} strokeWidth={2} trigger="none" aria-hidden="true" />
                {shown.length} 张
              </button>
            )}
            <span className="g-lib-tool" aria-hidden="true">
              <Palette size={14} strokeWidth={1.75} trigger="none" />
            </span>
          </div>
          <button type="button" className="g-lib-close" data-target="close" aria-label="关闭" tabIndex={-1} onClick={onClose}>
            <XSmall size={15} strokeWidth={1.75} trigger="none" />
          </button>
          {searching && options.length > 0 && filters.length < 2 && (
            <div className="k-popup g-lib-options">
              {options.slice(0, 5).map((tag) => (
                <button key={tag} type="button" data-target={`tag-${tag}`} onClick={() => add(tag)}>
                  {tag}
                  <em>{countOf(tag, shown)}</em>
                </button>
              ))}
            </div>
          )}
          {saving && (
            <div className="k-popup g-lib-save">
              <button type="button" data-target="save" onClick={onSave}>
                <FolderSearch size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
                存为智能文件夹…
              </button>
            </div>
          )}
        </header>
        <div className="g-lib-wall">
          {here.map((sample, index) => {
            const box = boxes.get(sample.id);
            const label = marks && !filters.length && sample.tags.length > 0 && index < 9 ? sample.tags[index % sample.tags.length] : null;
            return (
              <div
                key={sample.id}
                className="g-lib-card"
                data-target={`card-${sample.id}`}
                data-selected={selected === sample.id || undefined}
                data-away={!box || undefined}
                style={box ? { ...box, transitionDelay: `${Math.min(index, 14) * 9}ms` } : undefined}
              >
                <button
                  type="button"
                  tabIndex={onSelect && box ? 0 : -1}
                  aria-label={sample.tags.join(" ")}
                  aria-pressed={selected === sample.id}
                  disabled={!onSelect}
                  onClick={() => onSelect?.(sample.id)}
                >
                  <img src={sample.url ?? artUrl(sample.id)} alt="" draggable={false} />
                </button>
                {label && (
                  <span className="k-token is-24 is-paper g-lib-mark" style={{ animationDelay: `${index * 70}ms` }}>
                    {label}
                  </span>
                )}
                {onPin && box && (
                  <button type="button" className="g-lib-pin" aria-label="钉住" onClick={() => onPin(sample.id)}>
                    <Pin size={14} strokeWidth={1.75} trigger="none" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
