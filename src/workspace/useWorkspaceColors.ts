import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { PaletteCoverage } from "../bindings/PaletteCoverage";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { ColorFind } from "../colors/colorFind";
import { colorFilter, type ColorSearch, MOST, NO_COLORS, toggleColor } from "../colors/colorSearch";
import type { ColorView } from "../colors/useColorSearch";
import { type ColorSource, useAdopt } from "../colors/useColorCounts";
import { usePaletteFill } from "../colors/usePaletteFill";
import { useColorName } from "../colors/names";
import { useWallPick } from "../colors/useWallPick";
import { noOverlayOpen } from "../keymap/overlay";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { useTaggingFeedback } from "../tagging/TaggingFeedbackProvider";
import { useToast } from "../ui/Toast";
import type { Invalidate } from "./useBrowseResults";

const sameFilter = (a: ColorSearch, b: ColorSearch) =>
  JSON.stringify(colorFilter(a.list, a.tolerance)) === JSON.stringify(colorFilter(b.list, b.tolerance));

/** 图片页按颜色找：改颜色时墙跟着重查，所有张数用墙那一批色卡，没算完的在后台补。 */
export function useWorkspaceColors({
  view,
  safe,
  workspaceScope,
  conditions,
  pending,
  hidden,
  busy,
  palettes,
  invalidate,
  glide,
  dropSelection,
  onError,
}: {
  view: ColorView;
  safe: boolean;
  workspaceScope: WorkspaceScope;
  conditions: ConditionTree;
  /** 新的查找条件还没解析好：这时数出来的是旧条件的张数。 */
  pending: boolean;
  /** 图片页不在前面：不去数颜色，也不起补色。 */
  hidden: boolean;
  /** 正选着几张，或开着大图：墙先不动，忙完再换成新的一批。 */
  busy: boolean;
  /** 墙上这一批色卡算到哪里了。没有按颜色找时是空的。 */
  palettes: PaletteCoverage | null;
  invalidate: Invalidate;
  /** 下一次重排让墙慢慢让开：结果是自己换的，画师没有点什么，不能猛地一跳。 */
  glide: () => void;
  /** 换了颜色，选着的一批不再作数；只选着一张时留着，色卡上还能接着点。 */
  dropSelection: () => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("colors");
  const toast = useToast();
  const { search, setSearch, filter, open, setOpen, picking, version, active, adopt, release, advance } = view;

  const now = useRef({ search, dropSelection, glide });
  now.current = { search, dropSelection, glide };
  const change = useCallback(
    (next: ColorSearch) => {
      const { search, dropSelection } = now.current;
      if (next === search) return;
      now.current.search = next;
      setSearch(next);
      if (sameFilter(search, next)) return;
      invalidate({ kind: "colorsChanged" });
      dropSelection();
    },
    [setSearch, invalidate],
  );
  const clear = useCallback(() => change({ ...NO_COLORS, tolerance: now.current.search.tolerance }), [change]);
  const onFull = useCallback(() => {
    toast.show({ title: t("tooMany", { limit: MOST }) });
  }, [toast, t]);
  /** 点一下找，再点一下去掉。 */
  const toggle = useCallback(
    (hex: string) => {
      const next = toggleColor(now.current.search, hex);
      if (next) change(next);
      else onFull();
    },
    [change, onFull],
  );

  useAdopt(filter ? palettes : null, adopt);
  const source: ColorSource = useMemo(
    () => ({
      here: { scope: workspaceScope, conditions, cursor: null, limit: 1, knownPlaceholders: [], stackSets: false },
      safe,
      version,
      ready: !pending && (version !== null || filter === undefined),
      adopt,
      onError,
    }),
    [workspaceScope, conditions, safe, version, pending, filter, adopt, onError],
  );

  const { fill, coverage, running, caughtUp, bulk, held } = usePaletteFill({
    here: source.here,
    safe,
    enabled: !hidden,
    active,
    onError,
  });
  // 没在按颜色找时没有什么要守住：有新算好的，张数就跟上。选色区开着时等这一批补完，免得远山一直在变。
  const behind = version !== null && fill !== null && fill.version > version;
  useEffect(() => {
    if (behind && !filter && (!open || !running)) release();
  }, [behind, filter, open, running, release]);
  // 眼前的补完了，正看着的结果里却还没有它们：自己换成新的一批，墙在原处重读，卡片和阅读位置都留着。
  // 正在操作画面（多选、看大图、从墙上取色）时先不动，忙完这里再走一遍。
  const newer =
    filter && palettes && version !== null && coverage && caughtUp && coverage.ready > palettes.ready
      ? Math.max(version, coverage.version)
      : null;
  const next = newer === version || hidden || busy || picking || pending ? null : newer;
  useEffect(() => {
    if (next === null) return;
    advance(next);
    now.current.glide();
    invalidate({ kind: "listInvalidated" });
  }, [next, advance, invalidate]);

  const [refused, setRefused] = useState(0);
  const nudge = useTaggingFeedback()?.nudge;
  /** 打开或收起选色区。一大批图还没算完颜色时不打开，说明原因，并让右下角的进度动一下。 */
  const place = JSON.stringify([source.here, safe]);
  /** 选色区可以一直开着的位置：在这里打开过，或者这里算得差不多了。 */
  const settled = useRef(place);
  const openZone = useCallback(
    (next: boolean) => {
      if (next && held === null) settled.current = place;
      if (!next || held === null) return setOpen(next);
      setRefused((n) => n + 1);
      nudge?.();
    },
    [held, setOpen, nudge, place],
  );
  // 开着选色区走到一个还没算完的地方时收起；在原处导入一大批图时不打断。
  useEffect(() => {
    // 刚走到一大批没算完的位置、还没开始补时 held 也是 null，不能算数。
    if (coverage && !bulk) settled.current = place;
    else if (held !== null && open && settled.current !== place) setOpen(false);
  }, [coverage, bulk, held, open, place, setOpen]);

  const find: Omit<ColorFind, "findEverywhere"> = useMemo(
    () => ({
      search,
      toggle,
      source,
      narrowed: workspaceScope.kind !== "all" || conditions.conditions.length > 0 || search.list.length > 0,
    }),
    [search, toggle, source, workspaceScope, conditions],
  );
  return {
    change,
    clear,
    toggle,
    onFull,
    source,
    find,
    /** 不是 null 时按颜色找先不能打开：这里还有这么多张没算完。 */
    held,
    /** 没让打开过几次：每次都把原因再显示一遍。 */
    refused,
    setOpen: openZone,
  };
}

/** 选色区与图片墙之间的几样：墙上取色、Esc 退一层、看图取色后到整个图库里找。 */
export function useColorTools({
  view,
  colors,
  host,
  quiet,
  searchColor,
}: {
  view: ColorView;
  colors: ReturnType<typeof useWorkspaceColors>;
  host: HTMLElement | null;
  /** 图片页藏起或开着查看器：墙不在前面。 */
  quiet: boolean;
  searchColor: (hex: string, cardId: string, title: string) => void;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const { open, setOpen, picking, setPicking, search } = view;
  usePageKeymap(ESCAPE, () => (picking ? setPicking(false) : setOpen(false)), {
    disabled: quiet || !open,
    when: noOverlayOpen,
  });
  const pick = useWallPick({
    picking: picking && !quiet,
    onPicking: setPicking,
    host,
    search,
    source: colors.source,
    onChange: colors.change,
    onFull: colors.onFull,
  });
  const find: ColorFind = {
    ...colors.find,
    findEverywhere: (hex, cardId) => searchColor(hex, cardId, t("dropper.finding", { name: nameOf(hex) })),
  };
  return { pick, find };
}
const ESCAPE = ["wall.closeColors"] as const;

export type WorkspaceColors = ReturnType<typeof useWorkspaceColors>;
