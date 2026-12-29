import { Check, Search } from "kubai-icons-react/line";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { useDevicePixelRatio } from "../ui/devicePixelRatio";
import { useNight } from "../ui/nightTheme";
import type { ColorFind } from "./colorFind";
import { aloneFilter, MOST, previewFilter, twinOf } from "./colorSearch";
import { UNDER, underline } from "./mark";
import { useColorName } from "./names";
import { everywhere, useColorCounts } from "./useColorCounts";
import { washScale } from "./wash";

/** 只是路过颜料时最多写三位数，一千张起写“999+”；指到这句话上再写准确的。 */
const shortCount = (count: number) => (count > 999 ? "999+" : formatNumber(count));

/** 墨离这一段颜料的两头各多远，相邻两段的墨才不会连成一笔。 */
const INSET = 3;

type Props = {
  find: ColorFind;
  colors: readonly { hex: string }[];
  /** 每段颜料的左边界，末尾多一个右边界。 */
  hits: number[];
  /** 正指着第几段颜料，没有时是 -1。 */
  active: number;
  /** 正指着第几段底下的“找同色”。 */
  hot: number;
  onHot: (change: (now: number) => number) => void;
};

/**
 * 找同色：平时只有颜料，选中的几段底下各有一道墨。指着一段颜料，它底下浮出“找同色 999+ 张”；
 * 再指到这句话上，写准确的张数和点了以后剩几张。点一下按这种颜色找，再点取消，不碰剪贴板；复制色号是点颜料本身。
 */
export function FindRow({ find, colors, hits, active, hot, onHot }: Props) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const { search } = find;
  const alone = useMemo(() => colors.map(({ hex }) => aloneFilter(hex, search.tolerance)), [colors, search.tolerance]);
  const counts = useColorCounts(everywhere(find.source), alone);
  const shown = active >= 0 ? active : hot;
  // 全按比例排：拖动面板边时跟着颜料一起拉宽、压窄，停手后再按新宽度重画。
  const whole = hits[hits.length - 1];
  const share = (part: number, of: number) => `${(part / of) * 100}%`;
  return (
    <div className="find-row">
      {colors.map(({ hex }, i) => {
        const on = search.list.some((c) => c.hex === hex);
        const count = counts?.[i];
        const pointed = hot === i;
        const name = nameOf(hex);
        const enter = () => onHot(() => i);
        const leave = () => onHot((now) => (now === i ? -1 : now));
        const width = hits[i + 1] - hits[i];
        return (
          <button
            // 同一张图的几种主色各不相同，但不靠色值认
            key={i}
            type="button"
            aria-pressed={on}
            aria-label={count === undefined ? t("card.labelPending", { name }) : t("card.label", { name, count })}
            data-shown={shown === i || undefined}
            data-hot={pointed || undefined}
            style={{ left: share(hits[i], whole), width: share(width, whole) }}
            onPointerEnter={enter}
            onPointerLeave={leave}
            onFocus={enter}
            onBlur={leave}
            onClick={() => find.toggle(hex)}
          >
            {pointed && !on && <Ink kind="ghost" width={width} seed={i} />}
            <Ink kind="on" width={width} seed={i} blank={!on && !pointed} />
            <span className="find-line" style={{ left: share(-hits[i], width), width: share(whole, width) }}>
              <i style={{ width: share(hits[i] + INSET, whole) }} />
              <span className="find-label">
                {on ? (
                  <Check size={12} strokeWidth={2} trigger="none" aria-hidden="true" />
                ) : (
                  <Search size={12} strokeWidth={2} trigger="none" aria-hidden="true" />
                )}
                <span>
                  {count === undefined
                    ? t("card.seek")
                    : t(on ? "card.found" : "card.find", { count: pointed ? formatNumber(count) : shortCount(count) })}
                </span>
                {pointed && <After find={find} hex={hex} on={on} />}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 点了以后会怎样：已经在找的写“再点取消”；眼前不是整个图库时，写点了剩几张，数字和点下去的结果相同。 */
function After({ find: { search, source, narrowed }, hex, on }: { find: ColorFind; hex: string; on: boolean }) {
  const { t } = useTranslation("colors");
  const painted = search.list.length > 0;
  const full = search.list.length >= MOST && twinOf(search.list, hex) < 0;
  const next = useMemo(
    () => (on || full || !narrowed ? [] : [painted ? previewFilter(search, hex) : aloneFilter(hex, search.tolerance)]),
    [on, full, narrowed, painted, search, hex],
  );
  const here = useColorCounts(source, next)?.[0];
  if (on) return <span className="find-after">{t("card.undo")}</span>;
  if (here === undefined || next.length === 0) return null;
  return <b className="find-after">{t(painted ? "card.left" : "card.here", { count: here })}</b>;
}

/** 一段颜料底下的墨：`on` 是一道横，`ghost` 是一串点。`blank` 时先不画，逛图时不为没选的颜色白算。 */
function Ink({
  kind,
  width,
  seed,
  blank = false,
}: {
  kind: "on" | "ghost";
  width: number;
  seed: number;
  blank?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const night = useNight();
  const scale = washScale(useDevicePixelRatio());
  const length = Math.max(1, width - INSET * 2);
  useLayoutEffect(() => {
    if (!blank) underline(canvas.current!, length, { kind, seed, night, scale });
  }, [blank, kind, length, seed, night, scale]);
  return (
    <canvas
      ref={canvas}
      className={`find-ink is-${kind}`}
      style={{ left: INSET - UNDER.pad, width: `calc(100% + ${(UNDER.pad - INSET) * 2}px)`, height: UNDER.height }}
      aria-hidden="true"
    />
  );
}
