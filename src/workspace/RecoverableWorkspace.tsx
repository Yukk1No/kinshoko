import { useRef } from "react";
import { RecoveryPage } from "../shell/RecoveryPage";
import type { ReferenceRequest } from "../shell/useReferenceNavigation";
import { releaseStartup } from "../startupGate";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { LibraryWorkspace } from "./LibraryWorkspace";
import { useWorkspaceView } from "./useWorkspaceView";
import type { WorkspaceProps } from "./workspaceProps";

/** 图片页与它的错误边界。重试会重新挂载图片页，要留到重试之后的东西都在这一层。 */
export function RecoverableWorkspace({ resetKey, ...props }: WorkspaceProps & { resetKey: unknown }) {
  const view = useWorkspaceView(props.safe);
  /** 已经打开过的参考图请求：重试后不再打开一次，否则会换掉范围，或又打开那张出错的图。 */
  const servedReference = useRef<ReferenceRequest | null>(null);
  return (
    <ErrorBoundary
      surface="library-workspace"
      resetKey={resetKey}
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
      <LibraryWorkspace {...props} view={view} servedReference={servedReference} />
    </ErrorBoundary>
  );
}
