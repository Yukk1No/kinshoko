import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Candidate } from "../bindings/Candidate";
import type { RatingCandidate } from "../bindings/RatingCandidate";
import { useUiLang } from "../i18n";
import {
  isLensChanged,
  ratingCandidates,
  searchCandidates,
  workspaceCandidates,
  workspaceLibraryCandidates,
} from "../ipc";

export const LIMIT = 8;
const CANDIDATE_DEBOUNCE_MS = 80;

/**
 * 候选的身份（#76）：资料库、浏览视角（安全模式）、词表代次与输入的文字。候选只在身份与
 * 当前相同时显示；切换安全模式、词表变化或换了资料库后，旧候选这一帧就不再显示，迟到的
 * 响应也写不回来。后端按同一视角核对（`LensChanged`）。
 */
export type Lens = {
  libraryId: string;
  safe: boolean;
  generation: number;
  workspace?: boolean;
  /** 给这个资料库的图挑标签：封印按全部来源算（#425）。 */
  picking?: boolean;
};
export const lensKey = (lens: Lens, text: string) =>
  JSON.stringify([lens.libraryId, lens.safe, lens.generation, lens.workspace, lens.picking, text]);

export type CandidateState<T = Candidate> =
  | { status: "pending" | "stale"; list: [] }
  | { status: "ready"; list: T[] }
  | { status: "failed"; list: []; error: unknown };

/** 主查找始终可以按文字查找，标签与分级各自只贡献成功读到的选项。 */
export function useCandidates(lens: Lens, text: string): Candidate[] {
  return useCandidateState(lens, text).list;
}

/** 挑标签时只有成功读回的空列表才表示没有匹配。调用方要去掉已经有的标签时，多取几个补上。 */
export function useCandidateState(lens: Lens, text: string, limit = LIMIT): CandidateState {
  const lang = useUiLang();
  const key = lensKey(lens, text) + `#${limit}#${lang}`;
  const { libraryId, safe } = lens;
  return useCandidateRead(key, text, () =>
    lens.picking
      ? workspaceLibraryCandidates(libraryId, text, lang, limit, safe)
      : lens.workspace
        ? workspaceCandidates(text, lang, limit, safe)
        : searchCandidates(libraryId, text, lang, limit, safe),
  );
}

/** 分级候选与标签共用防抖和失效规则，但不依赖标签的语言和条数。 */
export function useRatingCandidates(lens: Lens, text: string): RatingCandidate[] {
  return useCandidateRead(lensKey(lens, text), text, () => ratingCandidates(text, lens.safe)).list;
}

function useCandidateRead<T>(key: string, text: string, read: () => Promise<T[]>): CandidateState<T> {
  const [found, setFound] = useState<(CandidateState<T> & { key: string }) | null>(null);
  // 清空后重新输入同一个词也要等这一次读取，不能复用上一次的空结果或失败。
  if (found && found.key !== key) setFound(null);
  const request = useEffectEvent(read);
  const prevText = useRef(text);
  useEffect(() => {
    if (!text.trim()) {
      prevText.current = text;
      return;
    }
    let alive = true;
    const run = () => {
      prevText.current = text;
      request().then(
        (list) => alive && setFound({ key, status: "ready", list }),
        (error) => {
          if (!alive) return;
          if (isLensChanged(error)) setFound({ key, status: "stale", list: [] });
          else setFound({ key, status: "failed", list: [], error });
        },
      );
    };
    const timer = prevText.current !== text ? setTimeout(run, CANDIDATE_DEBOUNCE_MS) : undefined;
    if (timer === undefined) run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, text]);
  return found?.key === key ? found : { status: "pending", list: [] };
}
