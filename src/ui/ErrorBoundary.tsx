import { Component, Fragment, type FragmentInstance, type ReactNode, useEffect } from "react";
import { logRenderError, type RenderSurface } from "../runLog";

/** 恢复界面能做的事：`retry` 重新渲染出错的那一块。 */
export type Recovery = { retry: () => void };

type Props = {
  /** 日志里区分哪个区域出错的标识，不上界面。 */
  surface: RenderSurface;
  /** 值变化时自动重试，换了页面或对象后不停在旧的恢复界面。 */
  resetKey?: unknown;
  /** 接住错误时做的事（放行启动加载页、收起菜单窗口）。 */
  onCatch?: () => void;
  /** 恢复界面：页面用 `RecoveryPage`，对话框用 `RecoveryDialog`，查看器用 `ViewerRecovery`。看不见的那一块给 null。 */
  fallback: (recovery: Recovery) => ReactNode;
  children: ReactNode;
};

type State = { phase: "healthy" | "failed" | "waiting" | "retrying" };

// Schedule confirmation after child effects. React processes commit errors before
// this update, so a failed attempt cannot acknowledge its own recovery.
function ConfirmRecovery({ confirm }: { confirm: () => void }) {
  useEffect(confirm, [confirm]);
  return null;
}

/**
 * 接住子树的渲染错误，换成恢复界面，并记一条脱敏的日志；界面上不出现错误原文。
 * 重试会重新挂载子树，子树自己的状态随之丢掉：要留下的状态放在边界外面。
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { phase: "healthy" };
  // 子树成功提交后才结束本次故障。重试仍失败时只通知调用方，不重复记日志。
  private reported = false;

  static getDerivedStateFromError(): State {
    return { phase: "failed" };
  }

  override componentDidCatch(): void {
    if (!this.reported) {
      this.reported = true;
      logRenderError(this.props.surface);
    }
    this.props.onCatch?.();
  }

  override componentDidUpdate(prev: Props): void {
    if (this.state.phase === "healthy") this.reported = false;
    if (this.state.phase === "failed" && !Object.is(prev.resetKey, this.props.resetKey)) this.retry();
  }

  private readonly retry = () =>
    this.setState({ phase: this.props.surface === "window:capture" ? "waiting" : "retrying" });

  private readonly confirm = () => {
    this.setState((state) => (state.phase === "retrying" ? { phase: "healthy" } : null));
  };

  // Capture starts empty and can stay empty until a later session. Observe only
  // this fragment's host elements, including ones added by a child state update.
  private readonly watchContent = (fragment: FragmentInstance | null) => {
    if (!fragment) return;
    const observer: ResizeObserver = {
      observe: () => this.setState((state) => (state.phase === "waiting" ? { phase: "retrying" } : null)),
      unobserve: () => {},
      disconnect: () => fragment.unobserveUsing(observer),
    };
    fragment.observeUsing(observer);
    return observer.disconnect;
  };

  override render(): ReactNode {
    const { children, fallback, surface, resetKey } = this.props;
    if (this.state.phase === "failed") return fallback({ retry: this.retry });
    const retrying = this.state.phase === "retrying";
    const closedMenu = surface === "desktop-menu" && resetKey === null;
    return (
      <>
        <Fragment ref={this.state.phase === "waiting" ? this.watchContent : null}>{children}</Fragment>
        {retrying && !closedMenu && <ConfirmRecovery confirm={this.confirm} />}
      </>
    );
  }
}
