import { createContext, useCallback, useContext, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { PixivWork } from "../bindings/PixivWork";
import type { ResolveTarget } from "../bindings/ResolveTarget";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { errorText } from "../ipc/commandError";
import { subscriptionResolveCollectedReference } from "../ipc/pixivBrowse";
import { useToast } from "../ui/Toast";

/**
 * “在图库里查看”（#956）：订阅页上一件已收作品（或它的一页）在图库里的参考图。详情面板、墙的右键菜单与查看器的
 * 已收菜单都调这同一个意图；哪张图能打开由后端按点下去那一刻的安全模式一次解析（`subscription_resolve_collected_reference`）。
 */
export type OpenCollected = (target: ResolveTarget) => void;

/** 没有它（单独渲染的订阅页）时不给“在图库里查看”。 */
export const OpenCollectedContext = createContext<OpenCollected | null>(null);

export function useOpenCollectedContext(): OpenCollected | null {
  return useContext(OpenCollectedContext);
}

/** 整件作品：后端取能打开的最前面一页。 */
export function workTarget(work: PixivWork): ResolveTarget {
  return { workId: work.id, pageCount: work.pageCount, page: null };
}

/** 作品的某一页（`index` 是 `work.pages` 的下标，发给后端的是 pixiv 的页序）。 */
export function pageTarget(work: PixivWork, index: number): ResolveTarget {
  return { workId: work.id, pageCount: work.pageCount, page: work.pages[index]?.sourcePage ?? index };
}

/**
 * 意图的实现，放在知道分区与安全模式的地方（主窗口）。点下去时记下导航凭据：第几次点、安全模式换过几次、离开过订阅页
 * 几次。回复到时三样都没变、并且后端给了能打开的参考图，才交给 `open`（在同一次提交里切回图片页、在查看器里打开它）。
 * 过期的回复（又点了别的、换了安全模式、离开了订阅页）不论成败都安静丢掉；打不开时留在订阅页给一条不说原因的轻提示。
 */
export function useOpenCollected({
  safe,
  here,
  open,
}: {
  /** 眼下的安全模式（订阅页用的那一份）。 */
  safe: boolean;
  /** 订阅页正显示着。 */
  here: boolean;
  open: (card: WorkspaceCard) => void;
}): OpenCollected {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const clicks = useRef(0);
  const lens = useRef(0);
  const visits = useRef(0);
  const safeNow = useRef(safe);
  safeNow.current = safe;
  const openRef = useRef(open);
  openRef.current = open;
  // biome-ignore lint/correctness/useExhaustiveDependencies(safe): 安全模式每换一次，之前发出的解析都作废
  useLayoutEffect(() => {
    lens.current += 1;
  }, [safe]);
  // biome-ignore lint/correctness/useExhaustiveDependencies(here): 离开或回到订阅页，之前发出的解析都作废
  useLayoutEffect(() => {
    visits.current += 1;
  }, [here]);
  useLayoutEffect(
    () => () => {
      visits.current += 1;
    },
    [],
  );

  return useCallback(
    (target: ResolveTarget) => {
      const ticket = { click: ++clicks.current, lens: lens.current, visit: visits.current };
      const current = () =>
        ticket.click === clicks.current && ticket.lens === lens.current && ticket.visit === visits.current;
      subscriptionResolveCollectedReference(target, safeNow.current).then(
        (resolution) => {
          if (!current()) return;
          if (resolution.kind === "open") openRef.current(resolution.card);
          else toast.show({ title: t("browse.openCollectedUnavailable"), tone: "info" });
        },
        (error: unknown) => {
          if (current()) toast.error(t("browse.openCollectedFailed", { error: errorText(error) }));
        },
      );
    },
    [t, toast],
  );
}
