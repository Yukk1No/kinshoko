import { errorText } from "../ipc/commandError";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { referenceCard } from "../desktop/openInKinshoko";
import { useToast } from "../ui/Toast";
import type { BrowserCard } from "../wall/Wall";
import type { WorkspaceProps } from "./workspaceProps";

/**
 * 订阅页“在图库里查看”（#956）：卡片已由后端按当前安全模式核验过，不再读一次。在渲染中接住，与切回图片页在同一次提交里
 * 交给 `open`（打开查看器）。图片页出错重来时，还没打开过的那次在挂载后补上；要放在换安全模式那次失效之后调用，否则刚打开就被它关上。
 */
export function useCardRequest(
  request: WorkspaceProps["cardRequest"],
  /** 已经打开过的那次请求，活得比图片页长。 */
  served: RefObject<WorkspaceProps["cardRequest"]>,
  open: (card: BrowserCard) => void,
) {
  const [handled, setHandled] = useState(request);
  if (handled !== request) {
    setHandled(request);
    if (request) open(request.card);
  }
  const mounting = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每个请求只打开一次；served 是图片页外面的 ref
  useEffect(() => {
    const missed = mounting.current && request && served.current !== request;
    mounting.current = false;
    served.current = request;
    if (missed) open(request.card);
  }, [request]);
}

export function useReferenceRequest(
  request: WorkspaceProps["referenceRequest"],
  /** 已经读完的那次请求，活得比图片页长：图片页出错重来时不再打开一次。 */
  served: RefObject<WorkspaceProps["referenceRequest"]>,
  safe: boolean,
  open: (card: BrowserCard) => void,
  showLibrary: (libraryId: string) => void,
) {
  const { t } = useTranslation("workspace");
  const toast = useToast();
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每个请求只读一次；safe 按请求那一刻，open 每次渲染都是新函数，换界面语言不重读
  useEffect(() => {
    if (!request || served.current === request) return;
    let alive = true;
    const { libraryId, imageId, kind } = request;
    referenceCard(libraryId, imageId, safe).then(
      (card) => {
        if (!alive) return;
        served.current = request;
        if (kind === "capture") showLibrary(libraryId);
        open(card);
      },
      (e) => {
        if (!alive) return;
        served.current = request;
        toast.error(t("openFailed", { error: errorText(e) }));
      },
    );
    return () => {
      alive = false;
    };
  }, [request]);
}
