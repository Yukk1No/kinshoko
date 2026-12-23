import { TriangleAlert } from "kubai-icons-react/line";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { i18n, SOURCE_LANG } from "../i18n/instance";
import enRender from "../i18n/locales/en/errors/render";
import zhRender from "../i18n/locales/zh-CN/errors/render";
import { logRenderError } from "../runLog";

export type ErrorBoundaryVariant = "root" | "panel" | "viewer" | "dialog";

export type ErrorBoundaryProps = {
  /** 日志里区分哪个区域出错的标识，不上界面。 */
  surface: string;
  /** 恢复界面的呈现形态：整窗、工作区面板、查看器或弹窗。 */
  variant: ErrorBoundaryVariant;
  /** 值变化时自动清除错误状态，避免切换页面或对象后停留在旧的恢复界面。 */
  resetKey?: unknown;
  /** 可选的关闭回调（弹窗、查看器），提供时显示“关闭”按钮。 */
  onClose?: () => void;
  /** 仅用于整窗恢复时自定义重载行为（默认 `window.location.reload()`）。 */
  onReload?: () => void;
  children: ReactNode;
};

type State = {
  hasError: boolean;
};

type RenderCopyKey = keyof typeof zhRender;

const FALLBACK_COPY = {
  "zh-CN": zhRender,
  en: enRender,
} as const;

function fallbackLang(): keyof typeof FALLBACK_COPY {
  const lang = i18n.language || (typeof document !== "undefined" ? document.documentElement.lang : SOURCE_LANG);
  return lang.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

function copy(key: RenderCopyKey): string {
  const fullKey = `errors:${key}` as const;
  if (i18n.isInitialized && i18n.exists(fullKey)) {
    const translated = i18n.t(key, { ns: "errors" });
    if (typeof translated === "string") return translated;
  }
  return FALLBACK_COPY[fallbackLang()][key];
}

const VARIANT_KEYS: Record<ErrorBoundaryVariant, { title: RenderCopyKey; hint: RenderCopyKey }> = {
  root: { title: "renderWindowTitle", hint: "renderWindowHint" },
  panel: { title: "renderPanelTitle", hint: "renderPanelHint" },
  viewer: { title: "renderViewerTitle", hint: "renderViewerHint" },
  dialog: { title: "renderDialogTitle", hint: "renderDialogHint" },
};

/**
 * 两层渲染错误边界（整窗兜底与局部区域隔离）：接住子树渲染异常、记录脱敏诊断日志，
 * 并用纸感恢复卡片提供重试、关闭或重新载入窗口操作，不向界面暴露调用栈或内部路径。
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    logRenderError(this.props.surface, error);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && !Object.is(prevProps.resetKey, this.props.resetKey)) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false });
  };

  private handleClose = (): void => {
    this.setState({ hasError: false });
    this.props.onClose?.();
  };

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children;

    const { variant, onClose, surface } = this.props;
    const keys = VARIANT_KEYS[variant];
    const title = copy(keys.title);
    const hint = copy(keys.hint);
    const isRoot = variant === "root";
    const isDialog = variant === "dialog";

    const card = (
      <div className={isRoot || isDialog ? "k-error-card" : "k-error-content"}>
        <div className="k-error-icon" aria-hidden="true">
          <TriangleAlert size={20} strokeWidth={2} aria-hidden="true" trigger="none" />
        </div>
        <h2 className="k-error-title k-phrases">{title}</h2>
        <p className="k-error-hint k-phrases">{hint}</p>
        <div className="k-error-actions">
          {isRoot ? (
            <>
              <button type="button" className="k-btn is-primary" onClick={this.handleReload}>
                <span className="k-label">{copy("renderReload")}</span>
              </button>
              <button type="button" className="k-btn" onClick={this.handleRetry}>
                <span className="k-label">{copy("renderRetry")}</span>
              </button>
            </>
          ) : (
            <>
              <button type="button" className="k-btn is-primary" onClick={this.handleRetry}>
                <span className="k-label">{copy("renderRetry")}</span>
              </button>
              {onClose && (
                <button type="button" className="k-btn" onClick={this.handleClose}>
                  <span className="k-label">{copy("renderClose")}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );

    return (
      <div
        className={`k-error-boundary is-${variant}`}
        role={isDialog ? "alertdialog" : "alert"}
        aria-modal={isDialog || undefined}
        aria-label={title}
        data-error-surface={surface}
      >
        {card}
      </div>
    );
  }
}
