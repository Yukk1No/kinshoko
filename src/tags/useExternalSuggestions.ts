import { useCallback, useEffect, useRef, useState } from "react";
import { externalSuggestions } from "../ipc";

const DEBOUNCE_MS = 80;
const LIMIT = 8;

/** 只为手输的外部名称联想。迁入时可预填首个候选，清空后仍能从原候选里挑。 */
export function useExternalSuggestions(initial: string[] = []) {
  const [draft, setDraft] = useState(initial[0] ?? "");
  const [suggestions, setSuggestions] = useState(initial);
  const sequence = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    sequence.current++;
  }, []);
  useEffect(() => cancel, [cancel]);

  const replaceDraft = (text: string) => {
    cancel();
    setDraft(text);
    setSuggestions(text.trim() ? [] : initial);
  };

  const change = (text: string) => {
    replaceDraft(text);
    if (!text.trim()) return;
    // 从输入时就作废旧请求，等候防抖期间或清空后重输同一个词也不会串用候选。
    const request = sequence.current;
    timer.current = window.setTimeout(() => {
      externalSuggestions(text, LIMIT).then(
        (names) => {
          if (sequence.current === request) setSuggestions(names);
        },
        // 联想失败仍可按输入的名称补上。
        () => {},
      );
    }, DEBOUNCE_MS);
  };

  return { draft, suggestions, change, select: replaceDraft };
}
