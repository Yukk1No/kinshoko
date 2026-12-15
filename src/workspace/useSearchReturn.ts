import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "../ui/Toast";
import type { SearchInput } from "../bindings/SearchInput";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import type { WorkspaceProps } from "./workspaceProps";

/** 回到跳转前的查找要记的东西。只留这一跳，只在内存里。 */
export type SearchSnapshot = {
  search: SearchInput;
  /** 查找框里的文件夹按哪个图库找（见 useSearchTree 的 `keep.owner`）。 */
  owner?: string;
  scope: WorkspaceScope;
  cardId: string;
  /** 放回跳转前已经解析好的条件树。 */
  adopt: () => void;
};

/** 此刻画面的状态：和跳过去那一刻有一项不同，返回入口就过期。 */
export type SearchView = {
  workspaceScope: WorkspaceScope;
  search: SearchInput;
  lens: string;
  vocabularyKey: number;
  section: WorkspaceProps["section"];
  hidden: boolean;
  status: WorkspaceStatus | null;
};

function viewKey({ workspaceScope, search, lens, vocabularyKey, section, hidden, status }: SearchView) {
  const libraries = status?.libraries.map((r) => [r.library.id, r.unavailable]);
  return JSON.stringify([workspaceScope, search, lens, vocabularyKey, section, hidden, libraries]);
}

/**
 * 跳进文件夹清掉了查找条件时（#519），给一条带“返回查找”的轻提示；点作者、角色、作品到了全部图片时
 * （`tag`）给“已转到全部图片”带“返回”。画师换了范围、又改了查找、切了安全模式或页面、图库离线，
 * 这条提示立即收掉，过后点不到旧内容。
 */
export function useSearchReturn(view: SearchView, restore: (snapshot: SearchSnapshot) => void) {
  const { t } = useTranslation("workspace");
  const toast = useToast();
  const [offered, setOffered] = useState<{ id: string; key: string } | null>(null);
  const current = viewKey(view);
  const latest = useRef({ current, restore });
  latest.current = { current, restore };
  const shown = useRef<{ id: string; key: string } | null>(null);

  useEffect(() => {
    if (!offered || offered.key === current) return;
    if (shown.current === offered) shown.current = null;
    toast.close(offered.id);
    setOffered(null);
  }, [offered, current, toast]);
  useEffect(
    () => () => {
      const active = shown.current;
      shown.current = null;
      if (active) toast.close(active.id);
    },
    [toast],
  );

  return (snapshot: SearchSnapshot, destination: SearchView, via: "folder" | "tag" = "folder") => {
    const previous = shown.current;
    shown.current = null;
    if (previous) toast.close(previous.id);
    const claim = { id: "", key: viewKey(destination) };
    claim.id = toast.show({
      title: via === "tag" ? t("movedToAll") : t("searchCleared"),
      onClose: () => {
        if (shown.current !== claim) return;
        shown.current = null;
        setOffered(null);
      },
      action: {
        label: via === "tag" ? t("goBack") : t("backToSearch"),
        // 提示收起有动画：点得到不代表还作数。
        onClick: () => {
          if (shown.current !== claim || latest.current.current !== claim.key) return;
          shown.current = null;
          setOffered(null);
          latest.current.restore(snapshot);
        },
      },
    });
    shown.current = claim;
    setOffered(claim);
  };
}
