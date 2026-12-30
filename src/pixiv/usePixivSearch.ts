import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { errorText } from "../ipc";
import { subscriptionWork } from "../ipc/pixivBrowse";
import { subscriptionFindArtist } from "../ipc/subscriptions";
import { useToast } from "../ui/Toast";
import { rememberSearch } from "./compass/searchHistory";
import type { SearchControls, SearchKind, SearchQuery } from "./compass/types";

export function usePixivSearch({
  safe,
  owner,
  onKeyword,
  onArtist,
  onWork,
}: {
  safe: boolean;
  owner: string | null;
  onKeyword: () => void;
  onArtist: (artist: Artist) => void;
  onWork: (work: PixivWork) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const [draft, setDraft] = useState({ open: false, text: "", kind: "works" as SearchKind });
  // 收起编辑条时保留结果胶囊，清除搜索时才一起移走。
  const [result, setResult] = useState<Extract<SearchQuery, { word: string }> | null>(null);

  // 编辑时同步作废旧查询，即使改回原值也不能让迟到的回复接管搜索。
  const lookup = useRef(0);
  const invalidate = useCallback(() => {
    lookup.current += 1;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 切换账号、安全视角和卸载时都要作废旧查询。
  useLayoutEffect(() => invalidate, [safe, owner, invalidate]);

  const edit = useCallback(
    (patch: Partial<typeof draft>) => {
      invalidate();
      setDraft((previous) => ({ ...previous, ...patch }));
    },
    [invalidate],
  );

  const clear = useCallback(() => {
    edit({ open: false, text: "" });
    setResult(null);
  }, [edit]);

  async function submit(query: SearchQuery) {
    const ask = ++lookup.current;
    if ("word" in query) {
      // 最近搜索会在同一事件里回填类型、文字并提交，直接用提交的关键词。
      rememberSearch(query);
      onKeyword();
      setResult(query);
      edit({ open: false });
      return;
    }

    try {
      if (query.kind === "artist") {
        const artist = await subscriptionFindArtist(query.id);
        if (ask !== lookup.current) return;
        clear();
        onArtist(artist);
        return;
      }
      const work = await subscriptionWork(query.id);
      if (ask !== lookup.current) return;
      if (!work || (safe && work.explicit)) {
        toast.error(t("browse.findWorkFailed", { error: t("browse.workNotFound") }));
        return;
      }
      setResult(null);
      edit({ open: false });
      onWork(work);
    } catch (error) {
      if (ask !== lookup.current) return;
      const key = query.kind === "artist" ? "browse.findArtistFailed" : "browse.findWorkFailed";
      toast.error(t(key, { error: errorText(error) }));
    }
  }

  const editor: SearchControls = {
    ...draft,
    onOpen: () => edit({ open: true }),
    onText: (text) => edit({ text }),
    onKind: (kind) => edit({ kind }),
    onSubmit: submit,
    onClose: () => edit({ open: false }),
  };

  const findArtists = () => edit({ kind: "artists", text: "", open: true });
  function restore(query: NonNullable<typeof result>) {
    edit({ open: false, text: query.word, kind: query.kind });
    setResult(query);
  }

  return { editor, result, clear, restore, findArtists };
}
