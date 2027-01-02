import { useCallback, useEffect, useRef } from "react";
import type { GuideWorkspace } from "../bindings/GuideWorkspace";
import { reportGuideWorkspace } from "../ipc/onboarding";
import { logFailure } from "../runLog";

type WorkspaceFacts = {
  text: boolean;
  color: boolean;
  count: number | null;
  selected: boolean;
};

// Observe the committed wall, including viewer and keyboard routes. No search
// strings, image IDs or counts leave this WebView.
export function useGuideWorkspace({ text, color, count, selected }: WorkspaceFacts) {
  const search = !text && !color ? "clear" : count === null ? "pending" : count > 0 ? "matched" : "empty";
  const last = useRef<GuideWorkspace>({ search: "clear", selected: false });
  const report = useCallback((search: GuideWorkspace["search"], selected: boolean) => {
    if (last.current.search === search && last.current.selected === selected) return;
    last.current = { search, selected };
    void reportGuideWorkspace(last.current).catch((error) => logFailure("guide workspace", error));
  }, []);
  useEffect(() => report(search, selected), [report, search, selected]);
  useEffect(() => () => report("clear", false), [report]);
}
