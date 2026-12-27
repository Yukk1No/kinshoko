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
  onSubmit,
  onKeyword,
  onArtist,
  onWork,
}: {
  safe: boolean;
  owner: string | null;
  onSubmit: () => void;
  onKeyword: () => void;
  onArtist: (artist: Artist) => void;
  onWork: (work: PixivWork) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<SearchKind>("works");
  // 收起编辑条时保留结果胶囊，清除搜索时才一起移走。
  const [result, setResult] = useState<Extract<SearchQuery, { word: string }> | null>(null);

  // 编辑时同步作废旧查询，即使改回原值也不能让迟到的回复接管搜索。
  const lookup = useRef(0);
  const invalidate = useCallback(() => {
    lookup.current += 1;
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 切换账号、安全视角和卸载时都要作废旧查询。
  useLayoutEffect(() => invalidate, [safe, owner, invalidate]);

  const clear = useCallback(() => {
    invalidate();
    setOpen(false);
    setText("");
    setResult(null);
  }, [invalidate]);

  async function submit(query: SearchQuery) {
    const ask = ++lookup.current;
    onSubmit();
    if ("word" in query) {
      // 最近搜索会在同一事件里回填类型、文字并提交，直接用提交的关键词。
      rememberSearch(query);
      onKeyword();
      setResult(query);
      setOpen(false);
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
      setOpen(false);
      onWork(work);
    } catch (error) {
      if (ask !== lookup.current) return;
      const key = query.kind === "artist" ? "browse.findArtistFailed" : "browse.findWorkFailed";
      toast.error(t(key, { error: errorText(error) }));
    }
  }

  const editor: SearchControls = {
    open,
    text,
    kind,
    onOpen: () => setOpen(true),
    onText: (value) => {
      invalidate();
      setText(value);
    },
    onKind: (value) => {
      invalidate();
      setKind(value);
    },
    onSubmit: submit,
    onClose: () => {
      invalidate();
      setOpen(false);
    },
  };

  function findArtists() {
    invalidate();
    setKind("artists");
    setText("");
    setOpen(true);
  }

  function restore(query: NonNullable<typeof result>) {
    invalidate();
    setOpen(false);
    setText(query.word);
    setKind(query.kind);
    setResult(query);
  }

  return { editor, result, clear, restore, findArtists };
}
