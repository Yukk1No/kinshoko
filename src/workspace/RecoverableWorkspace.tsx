import { useLayoutEffect, useMemo, useRef } from "react";
import { RecoveryPage } from "../shell/RecoveryPage";
import { releaseStartup } from "../startupGate";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { LibraryWorkspace } from "./LibraryWorkspace";
import { useWorkspaceView } from "./useWorkspaceView";
import type { ServedRequests, WorkspaceProps } from "./workspaceProps";

/** 图片页与它的错误边界。重试会重新挂载图片页，要留到重试之后的东西都在这一层。 */
export function RecoverableWorkspace({ resetKey, ...props }: WorkspaceProps & { resetKey: unknown }) {
  const view = useWorkspaceView(props.safe);
  const { captureRequest, referenceRequest, cardRequest, unfinishedTaggingRequest = 0 } = props;
  const reference = useRef<ServedRequests["reference"]["current"]>(null);
  const card = useRef<ServedRequests["card"]["current"]>(null);
  const unfinishedTagging = useRef(unfinishedTaggingRequest);
  const served = useMemo(() => ({ reference, card, unfinishedTagging }), []);
  // `cardRequest` 的图是按当时的安全模式核验的：安全模式切换过，还没打开的那次就作废。
  const latestCard = useRef(cardRequest);
  latestCard.current = cardRequest;
  // biome-ignore lint/correctness/useExhaustiveDependencies(props.safe): 安全模式每切换一次作废一次
  useLayoutEffect(() => {
    card.current = latestCard.current;
  }, [props.safe]);
  // 画师又要看别的东西：恢复界面让开，自动重来一次。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只要一个随这些值变化的标识
  const attempt = useMemo(
    () => ({}),
    [resetKey, captureRequest, referenceRequest, cardRequest, unfinishedTaggingRequest],
  );
  return (
    <ErrorBoundary
      surface="library-workspace"
      resetKey={attempt}
      onCatch={releaseStartup}
      fallback={({ retry }) => (
        <RecoveryPage
          retry={retry}
          onShowAll={
            view.filtered
              ? () => {
                  view.showAll();
                  retry();
                }
              : undefined
          }
          frame={{ hidden: props.hidden, "data-swap-under": props.swapUnder ?? undefined }}
        />
      )}
    >
      <LibraryWorkspace {...props} view={view} served={served} />
    </ErrorBoundary>
  );
}
