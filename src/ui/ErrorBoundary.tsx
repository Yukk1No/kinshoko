import { Component, type ReactNode } from "react";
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

/**
 * 接住子树的渲染错误，换成恢复界面，并记一条脱敏的日志；界面上不出现错误原文。
 * 重试会重新挂载子树，子树自己的状态随之丢掉：要留下的状态放在边界外面。
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };
  // 一次切换可能触发多次捕获。只合并本次故障的日志，每次捕获仍通知调用方。
  private reported = false;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(): void {
    if (!this.reported) {
      this.reported = true;
      logRenderError(this.props.surface);
    }
    this.props.onCatch?.();
  }

  override componentDidUpdate(prev: Props): void {
    if (!this.state.failed) this.reported = false;
    else if (!Object.is(prev.resetKey, this.props.resetKey)) this.retry();
  }

  private readonly retry = () => {
    this.reported = false;
    this.setState({ failed: false });
  };

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback({ retry: this.retry }) : this.props.children;
  }
}
