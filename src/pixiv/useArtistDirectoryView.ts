import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";

export type DirectoryRelation = "all" | "subscribed" | "unsubscribed";
export type DirectorySort = "name" | "recent" | "most";
export type DirectoryMode = "grid" | "list";

function byName(a: DirectoryArtist, b: DirectoryArtist, collator: Intl.Collator) {
  return collator.compare(a.name, b.name) || a.userId.localeCompare(b.userId);
}

/** 目录筛选与视图状态。图库与静默时长只描述订阅；勾上它们时未订阅的画师不出现在结果里。 */
export function useArtistDirectoryView(rows: readonly DirectoryArtist[] | null) {
  const { i18n } = useTranslation();
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const [relation, setRelation] = useState<DirectoryRelation>("all");
  const [library, setLibrary] = useState("");
  const [quiet, setQuiet] = useState("0");
  const [sort, setSort] = useState<DirectorySort>("name");
  const [mode, setMode] = useState<DirectoryMode>("grid");
  const [selecting, setSelecting] = useState(false);
  const [search, setSearch] = useState("");

  const counts = useMemo(() => {
    const all = rows?.length ?? 0;
    const subscribed = rows?.filter((row) => row.subscription).length ?? 0;
    return { all, subscribed, unsubscribed: all - subscribed };
  }, [rows]);

  const index = useMemo(() => {
    const entries = (rows ?? []).map((row) => ({ row, text: `${row.name} ${row.userId}`.toLowerCase() }));
    return entries.sort(({ row: a }, { row: b }) => {
      if (sort === "recent") return (b.lastReceivedAt ?? 0) - (a.lastReceivedAt ?? 0) || byName(a, b, collator);
      if (sort === "most") return b.received - a.received || byName(a, b, collator);
      return byName(a, b, collator);
    });
  }, [rows, sort, collator]);

  const word = search.trim().toLowerCase();
  const { filtered, unsubscribedMatches } = useMemo(() => {
    const quietMonths = Number(quiet);
    const cutoff = quietMonths > 0 ? Date.now() - quietMonths * 30 * 86_400_000 : null;
    const filtered: DirectoryArtist[] = [];
    let unsubscribedMatches = 0;
    for (const { row, text } of index) {
      if (word && !text.includes(word)) continue;
      // “看未订阅的匹配”会清掉图库和静默筛选，先按搜索词计数。
      if (word && !row.subscription && relation !== "unsubscribed") unsubscribedMatches++;
      if (relation === "subscribed" && !row.subscription) continue;
      if (relation === "unsubscribed" && row.subscription) continue;
      if (!row.subscription && (library || cutoff !== null)) continue;
      if (library && row.subscription?.libraryId !== library) continue;
      const lastNewAt = row.lastReceivedAt ?? row.subscription?.createdAt ?? 0;
      if (cutoff !== null && lastNewAt >= cutoff) continue;
      filtered.push(row);
    }
    return { filtered, unsubscribedMatches };
  }, [index, relation, word, library, quiet]);

  const reset = useCallback((next: "all" | "unsubscribed") => {
    setLibrary("");
    setQuiet("0");
    setRelation(next);
    if (next === "all") setSearch("");
  }, []);

  return useMemo(
    () => ({
      relation,
      setRelation,
      library,
      setLibrary,
      quiet,
      setQuiet,
      sort,
      setSort,
      mode,
      setMode,
      selecting,
      setSelecting,
      search,
      setSearch,
      filtering: !!search.trim() || relation !== "all" || !!library || quiet !== "0",
      clearFilters: () => reset("all"),
      showUnsubscribed: () => reset("unsubscribed"),
      counts,
      filtered,
      unsubscribedMatches,
    }),
    [relation, library, quiet, sort, mode, selecting, search, counts, filtered, unsubscribedMatches, reset],
  );
}

export type ArtistDirectoryView = ReturnType<typeof useArtistDirectoryView>;
