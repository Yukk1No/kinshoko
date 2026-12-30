import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { PaletteCoverage } from "../bindings/PaletteCoverage";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { ColorFind } from "../colors/colorFind";
import { colorFilter, type ColorSearch, MOST, NO_COLORS, toggleColor } from "../colors/colorSearch";
import type { ColorView } from "../colors/useColorSearch";
import { type ColorSource, placeOf, useAdopt, useColorSpread } from "../colors/useColorCounts";
import { useColorName } from "../colors/names";
import { useWallPick } from "../colors/useWallPick";
import { noOverlayOpen } from "../keymap/overlay";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { startPaletteFill } from "../ipc/colors";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { paletteFillKey, paletteFillMirror } from "../state/colors";
import { useToast } from "../ui/Toast";
import type { Invalidate } from "./useBrowseResults";

const sameFilter = (a: ColorSearch, b: ColorSearch) =>
  JSON.stringify(colorFilter(a.list, a.tolerance)) === JSON.stringify(colorFilter(b.list, b.tolerance));

/** 图片页按颜色找：改颜色时墙跟着重查，所有张数用墙那一批色卡，旧图没算完时在后台补。 */
export function useWorkspaceColors({
  view,
  safe,
  workspaceScope,
  conditions,
  pending,
  palettes,
  invalidate,
  dropSelection,
  onError,
}: {
  view: ColorView;
  safe: boolean;
  workspaceScope: WorkspaceScope;
  conditions: ConditionTree;
  /** 新的查找条件还没解析好：这时数出来的是旧条件的张数。 */
  pending: boolean;
  /** 墙上这一批色卡算到哪里了。没有按颜色找时是空的。 */
  palettes: PaletteCoverage | null;
  invalidate: Invalidate;
  /** 换了颜色，选着的一批不再作数；只选着一张时留着，色卡上还能接着点。 */
  dropSelection: () => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("colors");
  const toast = useToast();
  const { search, setSearch, filter, open, version, turn, active, adopt, release } = view;

  const now = useRef({ search, dropSelection });
  now.current = { search, dropSelection };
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

  // 选色区开着、还没选颜色时，从色谱的答案里知道还差几张。
  const spread = useColorSpread(source, open);
  const coverage = (filter ? palettes : null) ?? spread.palettes;
  const missing = active && coverage ? coverage.pending : 0;
  const started = useRef("");
  useEffect(() => {
    if (missing === 0 || version === null) return;
    const place = JSON.stringify([source.here, safe, turn]);
    if (started.current === place) return;
    started.current = place;
    startPaletteFill(placeOf(source), safe).catch(onError);
  }, [missing, version, source, safe, turn, onError]);

  const fill = useBackendMirror(paletteFillMirror, paletteFillKey(safe), version !== null).value;
  // 没在找颜色时没有什么要守住：有新算好的，张数就跟上。
  const behind = version !== null && fill !== null && fill.version > version;
  useEffect(() => {
    if (!active && behind) release();
  }, [active, behind, release]);

  const find: Omit<ColorFind, "findEverywhere"> = useMemo(
    () => ({
      search,
      toggle,
      source,
      narrowed: workspaceScope.kind !== "all" || conditions.conditions.length > 0 || search.list.length > 0,
    }),
    [search, toggle, source, workspaceScope, conditions],
  );
  return { change, clear, toggle, onFull, source, missing, fill, find };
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
