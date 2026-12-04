import { useMemo, useState } from "react";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";

export type DirectoryRelation = "all" | "subscribed" | "unsubscribed";
export type DirectorySort = "name" | "recent" | "most";
export type DirectoryMode = "grid" | "list";

function byName(a: DirectoryArtist, b: DirectoryArtist) {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.userId.localeCompare(b.userId);
}

/** 目录筛选与视图状态。图库与静默时长只描述订阅；勾上它们时未订阅的画师不出现在结果里。 */
export function useArtistDirectoryView(rows: readonly DirectoryArtist[] | null) {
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

  const filtered = useMemo(() => {
    if (!rows) return [];
    const word = search.trim().toLowerCase();
    const quietMonths = Number(quiet);
    const cutoff = quietMonths > 0 ? Date.now() - quietMonths * 30 * 86_400_000 : null;
    const list = rows.filter((row) => {
      if (relation === "subscribed" && !row.subscription) return false;
      if (relation === "unsubscribed" && row.subscription) return false;
      if (word && !`${row.name} ${row.userId}`.toLowerCase().includes(word)) return false;
      if (!row.subscription && (library || cutoff !== null)) return false;
      if (library && row.subscription?.libraryId !== library) return false;
      if (cutoff !== null && (row.lastReceivedAt ?? 0) >= cutoff) return false;
      return true;
    });
    list.sort((a, b) => {
      if (sort === "recent") return (b.lastReceivedAt ?? 0) - (a.lastReceivedAt ?? 0) || byName(a, b);
      if (sort === "most") return b.received - a.received || byName(a, b);
      return byName(a, b);
    });
    return list;
  }, [rows, relation, search, library, quiet, sort]);

  const unsubscribedMatches = useMemo(() => {
    if (!rows || relation === "unsubscribed" || !search.trim()) return 0;
    const word = search.trim().toLowerCase();
    return rows.filter((row) => !row.subscription && `${row.name} ${row.userId}`.toLowerCase().includes(word)).length;
  }, [rows, relation, search]);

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
      counts,
      filtered,
      unsubscribedMatches,
    }),
    [relation, library, quiet, sort, mode, selecting, search, counts, filtered, unsubscribedMatches],
  );
}

export type ArtistDirectoryView = ReturnType<typeof useArtistDirectoryView>;
