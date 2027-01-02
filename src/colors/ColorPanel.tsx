import { ChevronDown, Pipette } from "kubai-icons-react/line";
import { type CSSProperties, type PointerEvent, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ColorTolerance } from "../bindings/ColorTolerance";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Tip } from "../ui/Tip";
import { aloneFilter, type ColorSearch, MOST, NO_COLORS, previewFilter, toggleColor, twinOf } from "./colorSearch";
import { Dab } from "./Dab";
import { useColorName } from "./names";
import { PRESETS } from "./naming";
import { TOLERANCES } from "./reach";
import { Ruler } from "./Ruler";
import type { Peek } from "./rulerLayout";
import { Trays } from "./Trays";
import { type ColorSource, useColorCounts, useColorSpread, useSettled } from "./useColorCounts";
import { useDraft } from "./useDraft";

/** 指针在一种颜色上停这么久才去数张数。 */
const ASK = 60;

type Props = {
  search: ColorSearch;
  onChange: (next: ColorSearch) => void;
  /** 已经满了，又点了一种。 */
  onFull: () => void;
  source: ColorSource;
  picking: boolean;
  onPicking: (picking: boolean) => void;
  /** 主区很窄：三档挪到试色旁边，整块只有三行。 */
  compact: boolean;
  /** 顶栏里的查找框收成了钮：张数、清空与收起都写在这里。 */
  tools?: { count: string | null; onCollapse: () => void } | null;
};

/** 选色区：顶栏下面推开的一条，不盖住画。上面一句话写着在找什么，中间是尺子，下面一排试色。 */
export function ColorPanel({ search, onChange, onFull, source, picking, onPicking, compact, tools }: Props) {
  const { t } = useTranslation("colors");
  const { shown, change } = useDraft(search, onChange);
  const [peek, setPeekState] = useState<Peek | null>(null);
  const setPeek = useCallback(
    (next: Peek | null) =>
      setPeekState((now) =>
        now?.hex === next?.hex && now?.own === next?.own && now?.side === next?.side ? now : next,
      ),
    [],
  );
  const [pulling, setPulling] = useState(false);
  const { counts } = useColorSpread(source);
  const settle = (next: ColorSearch | null) => (next ? change(next, true) : onFull());
  const tolerance = (
    <SegmentedControl<ColorTolerance>
      className="tol-seg"
      label={t("tolerance.label")}
      value={shown.tolerance}
      options={TOLERANCES.map((value) => ({ value, label: t(`tolerance.${value}`) }))}
      onChange={(next) => change({ ...shown, tolerance: next }, true)}
    />
  );
  return (
    <section
      className="ruler-panel"
      aria-label={t("title")}
      data-many={shown.list.length > 3 || undefined}
      data-compact={compact || undefined}
    >
      <div className="cond">
        <div className="trays">
          <Trays search={shown} onChange={settle} compact={compact} />
        </div>
        <div className="cond-tools">
          {!compact && tolerance}
          {tools && shown.list.length > 0 && (
            <>
              <span className="cond-count" role="status">
                {tools.count}
              </span>
              <button
                type="button"
                className="k-btn is-quiet is-sm"
                onClick={() => settle({ ...NO_COLORS, tolerance: shown.tolerance })}
              >
                {t("clear")}
              </button>
            </>
          )}
          <Tip label={t("pick")}>
            <button
              type="button"
              className="k-icon-btn"
              aria-label={t("pick")}
              aria-pressed={picking}
              onClick={() => onPicking(!picking)}
              data-kubai-trigger
            >
              <Pipette size={16} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
            </button>
          </Tip>
          {tools && (
            <Tip label={t("collapse")}>
              <button
                type="button"
                className="k-icon-btn is-up"
                aria-label={t("collapse")}
                onClick={tools.onCollapse}
                data-kubai-trigger
              >
                <ChevronDown size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />
              </button>
            </Tip>
          )}
        </div>
      </div>
      <Ruler
        search={shown}
        onChange={(next, settled) => (next ? change(next, settled) : onFull())}
        peek={peek}
        onPeek={setPeek}
        onPulling={setPulling}
        counts={counts}
        tip={(at) => <PeekSay peek={at} search={shown} pulling={pulling} source={source} />}
      />
      <div className="ruler-foot">
        <Presets search={shown} onChange={settle} onPeek={setPeek} source={source} compact={compact} />
        {compact && tolerance}
      </div>
    </section>
  );
}

/** 指针底下那一种单独有几张，加上以后还剩几张。数的就是点下去之后的那组条件，用的也是墙那一批色卡。 */
function PeekSay({
  peek,
  search,
  pulling,
  source,
}: {
  peek: Peek;
  search: ColorSearch;
  pulling: boolean;
  source: ColorSource;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const { hex, own } = peek;
  const others = own >= 0 ? search.list.length - 1 : search.list.length;
  const full = own < 0 && search.list.length >= MOST && twinOf(search.list, hex) < 0;
  const now = useMemo(
    () => ({
      hex,
      filters: [aloneFilter(hex, search.tolerance), ...(others && !full ? [previewFilter(search, hex, own)] : [])],
    }),
    [hex, own, others, full, search],
  );
  const asked = useSettled(now, ASK);
  const counts = useColorCounts(source, asked?.filters ?? []);
  const fresh = asked?.hex === hex ? counts : null;
  const [n, left] = fresh ?? [null, null];
  return (
    <>
      <Dab hex={hex} width={18} height={12} />
      <b>{own >= 0 && pulling ? t(`tolerance.${search.tolerance}`) : nameOf(hex)}</b>
      {n !== null && <span className="tip-n">{n ? t("count", { count: n }) : t("none")}</span>}
      {n !== null && n > 0 && left !== undefined && left !== null && (
        <span className="tip-left" data-none={left === 0 || undefined}>
          {own >= 0
            ? left
              ? t("togetherLeft", { count: left })
              : t("togetherNone")
            : left
              ? t("addedLeft", { count: left })
              : t("addedNone")}
        </span>
      )}
    </>
  );
}

/** 常用色：试色纸上手涂的十三笔，名字写在底下。正在找的一笔底下划一道墨，点一下就去掉。 */
function Presets({
  search,
  onChange,
  onPeek,
  source,
  compact,
}: {
  search: ColorSearch;
  onChange: (next: ColorSearch | null) => void;
  onPeek: (peek: Peek | null) => void;
  source: ColorSource;
  compact: boolean;
}) {
  const { t } = useTranslation("colors");
  const { tolerance } = search;
  const filters = useMemo(() => PRESETS.map(({ hex }) => aloneFilter(hex, tolerance)), [tolerance]);
  const counts = useColorCounts(source, filters);
  const onPointerMove = (event: PointerEvent) => {
    const hex = (event.target as Element).closest<HTMLElement>(".preset")?.dataset.hex;
    onPeek(hex ? { hex, own: search.list.findIndex((c) => c.hex === hex), side: 0 } : null);
  };
  return (
    <div
      className="presets"
      role="group"
      aria-label={t("presets")}
      onPointerMove={onPointerMove}
      onPointerLeave={() => onPeek(null)}
    >
      {PRESETS.map(({ name, hex, part }, i) => {
        const count = counts?.[i];
        const said = t(`names.${name}`);
        return [
          i > 0 && PRESETS[i - 1].part !== part && <span key={`gap-${name}`} className="preset-gap" />,
          <button
            key={name}
            type="button"
            className="preset"
            style={{ "--i": i } as CSSProperties}
            data-hex={hex}
            data-none={count === 0 || undefined}
            data-count={count}
            aria-pressed={search.list.some((c) => c.hex === hex)}
            aria-label={
              count === undefined
                ? said
                : count
                  ? t("presetSome", { name: said, count })
                  : t("presetNone", { name: said })
            }
            onClick={() => onChange(toggleColor(search, hex))}
          >
            <Dab hex={hex} height={compact ? 18 : 20} />
            <span className="preset-name">{said}</span>
          </button>,
        ];
      })}
    </div>
  );
}
