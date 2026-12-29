import { Check, Search } from "kubai-icons-react/line";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import type { ColorFind } from "./colorFind";
import { aloneFilter, MOST, previewFilter, twinOf } from "./colorSearch";
import { useColorName } from "./names";
import { everywhere, useColorCounts } from "./useColorCounts";

/** 索引里最多写三位数，一千张起写“999+”；准确的张数在尺寸行里看。 */
const shortCount = (count: number) => (count > 999 ? "999+" : formatNumber(count));

/** 第一格多宽时写全“同色 16 张”，多宽时只写“16 张”；再窄只写数。 */
const FULL = 92;
const UNIT = 56;
/** 比这还窄的格子，勾和内边距都小一号，数字仍对着自己那一段。 */
const TIGHT = 44;

const isPicked = ({ search }: ColorFind, hex: string) => search.list.some((c) => c.hex === hex);

/**
 * 找同色：颜料下面一行索引，像色样册每条色样底下的编号。细线对着自己那一段颜料，数字是整个图库里有几张。
 * 点一下按这种颜色找，再点取消；不碰剪贴板。复制色号是点颜料本身。
 */
export function FindRow({
  find,
  colors,
  hits,
  hot,
  onHot,
}: {
  find: ColorFind;
  colors: readonly { hex: string }[];
  /** 每段颜料的左边界，末尾多一个右边界。 */
  hits: number[];
  hot: number;
  onHot: (change: (now: number) => number) => void;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const counts = useColorCounts(everywhere(find.source), useAlone(find, colors));
  return (
    <div className="find-row">
      {colors.map(({ hex }, i) => {
        const on = isPicked(find, hex);
        const count = counts?.[i];
        const width = hits[i + 1] - hits[i];
        const said = count === undefined ? "" : shortCount(count);
        const text =
          i > 0 || count === undefined || width < UNIT
            ? said
            : t(width >= FULL ? "card.same" : "card.count", { count: said });
        const tight = width < TIGHT;
        const name = nameOf(hex);
        const enter = () => onHot(() => i);
        const leave = () => onHot((now) => (now === i ? -1 : now));
        return (
          <button
            // 同一张图的几种主色各不相同，但不靠色值认
            key={i}
            type="button"
            aria-pressed={on}
            aria-label={count === undefined ? t("card.findPending", { name }) : t("card.find", { name, count })}
            data-hot={hot === i || undefined}
            data-tight={tight || undefined}
            style={{ left: hits[i], width }}
            onPointerEnter={enter}
            onPointerLeave={leave}
            onFocus={enter}
            onBlur={leave}
            onClick={() => find.toggle(hex)}
          >
            <span>
              {on ? (
                <Check size={tight ? 10 : 12} strokeWidth={2} trigger="none" aria-hidden="true" />
              ) : (
                i === 0 && <Search size={12} strokeWidth={2} trigger="none" aria-hidden="true" />
              )}
              {text}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const useAlone = ({ search: { tolerance } }: ColorFind, colors: readonly { hex: string }[]) =>
  useMemo(() => colors.map(({ hex }) => aloneFilter(hex, tolerance)), [colors, tolerance]);

/** 尺寸行还留着“1300 × 867”时，两句话最多这么宽（半个汉字算 1）；再长就先收起尺寸。 */
const ROOM = 24;
const widthOf = (text: string) => [...text].reduce((sum, char) => sum + (char > "\u2e80" ? 2 : 1), 0);

/** 指着索引的一格时尺寸行里写的：库里准确有几张；已经有条件时，再说点了以后剩几张。 */
export function FindReading({
  find,
  colors,
  hot,
}: {
  find: ColorFind;
  colors: readonly { hex: string }[];
  hot: number;
}) {
  const { t } = useTranslation("colors");
  const { search, source, narrowed } = find;
  const { hex } = colors[hot];
  const all = useColorCounts(everywhere(source), useAlone(find, colors))?.[hot];
  const on = isPicked(find, hex);
  const painted = search.list.length > 0;
  const full = search.list.length >= MOST && twinOf(search.list, hex) < 0;
  const next = useMemo(
    () => (on || full || !narrowed ? [] : [painted ? previewFilter(search, hex) : aloneFilter(hex, search.tolerance)]),
    [on, full, narrowed, painted, search, hex],
  );
  const here = useColorCounts(source, next)?.[0];
  if (all === undefined) return null;
  const library = all ? t("card.inLibrary", { count: all }) : t("card.noneInLibrary");
  const after = on
    ? t("card.undo")
    : here !== undefined && !full && narrowed
      ? t(painted ? "card.left" : "card.here", { count: here })
      : null;
  return (
    <>
      <span data-long={(after !== null && widthOf(library + after) > ROOM) || undefined}>{library}</span>
      {after && <b>{after}</b>}
    </>
  );
}
