import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { referenceCard } from "../desktop/openInKinshoko";
import { errorText } from "../ipc/commandError";
import type { ReferenceRequest } from "../shell/useReferenceNavigation";
import { useSafeModeSetting } from "../shell/useShellSettings";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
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

// 请求对象由主窗口持有。图片页出错重挂时仍按首次读取的视角判断，不把重试当作新请求。
const requestLens = new WeakMap<ReferenceRequest, { safe: boolean; generation: number }>();

export function useReferenceRequest(
  request: WorkspaceProps["referenceRequest"],
  /** 已经读完或作废的那次请求，活得比图片页长：图片页出错重来时不再打开一次。 */
  served: RefObject<WorkspaceProps["referenceRequest"]>,
  safe: boolean,
  open: (card: BrowserCard) => void,
  showLibrary: (libraryId: string) => void,
) {
  const { t } = useTranslation("workspace");
  const toast = useToast();
  const generation = useSafeModeSetting().value?.generation ?? 0;
  const deliver = useEffectEvent((card: BrowserCard) => {
    if (request?.kind === "capture") showLibrary(request.libraryId);
    open(card);
  });
  const fail = useEffectEvent((error: unknown) => toast.error(t("openFailed", { error: errorText(error) })));

  useLayoutEffect(() => {
    if (!request || served.current === request) return;
    const lens = requestLens.get(request);
    if (lens && (lens.safe !== safe || lens.generation !== generation)) {
      served.current = request;
      return;
    }
    requestLens.set(request, { safe, generation });

    const controller = new AbortController();
    const consume = () => {
      if (controller.signal.aborted) return false;
      served.current = request;
      // 设置推送可能已经到达镜像，React 还没提交新视角。
      return (safeModeMirror.snapshot(SAFE_MODE_KEY).value?.generation ?? 0) === generation;
    };
    referenceCard(request.libraryId, request.imageId, safe).then(
      (card) => {
        if (consume()) deliver(card);
      },
      (error) => {
        if (consume()) fail(error);
      },
    );
    return () => controller.abort();
  }, [request, served, safe, generation]);
}
