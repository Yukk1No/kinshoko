// 每个页面入口共用的启动步骤（#147）：主窗口（src/main.tsx）、截图框选窗口（./capture.tsx）与钉图菜单窗口
// （./desktop-menu.tsx）各是一个页面，启动时都走这里。窗口与页面的对应见 ./windows.ts。
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { followInterfaceLanguage } from "../i18n";
import { loadWindowText } from "../i18n/bundles";
import { recordUncaughtErrors } from "../runLog";
import { blockBrowserMenu } from "../ui/browserMenu";
import { ErrorBoundary, type Recovery } from "../ui/ErrorBoundary";
import { TipProvider } from "../ui/Tip";
import { WINDOWS, type WindowView } from "./windows";

/**
 * 这个页面是哪种窗口。页面文件在 `<html data-view>` 里写定；借主窗口页面的变体（还原度门槛实验，
 * `?view=fidelity-gate`）按查询参数改写它，样式与脚本都按这个值区分窗口。
 */
function pageView(): WindowView {
  const root = document.documentElement;
  const variant = new URLSearchParams(location.search).get("view");
  const page = WINDOWS.find((w) => w.view === variant) ?? WINDOWS.find((w) => w.view === root.dataset.view);
  const resolved = page?.view ?? "main";
  root.dataset.view = resolved;
  return resolved;
}

/** 这个页面是哪种窗口。 */
export const view = pageView();

// 这种窗口当前界面语言的文案（#147）：入口模块一开始就去取，和其余模块的加载并行；渲染前等它到齐。
const textReady = loadWindowText(view);

/** 每种窗口启动时都做的事。 */
export function startWindow(): void {
  // 不弹 WebView 自带的浏览器菜单（#229）。
  blockBrowserMenu(window);
  // 跟着核心的界面语言，切换后立即更新（#354）。
  followInterfaceLanguage();
  // 没有接住的错误记进运行日志（#219）。
  recordUncaughtErrors(window);
}

/**
 * 文案到齐后把窗口的界面渲染进页面的 `#root`。文案没取到时照样渲染，错误交给运行日志
 * （`recordUncaughtErrors` 接住没处理的 Promise 失败）。`fallback` 是整个界面都没能显示时换上的恢复界面，
 * 每种窗口的样子不同，由页面入口给出。
 */
export function mount(ui: ReactNode, fallback: (recovery: Recovery) => ReactNode): void {
  void textReady.finally(() => {
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <ErrorBoundary surface={`window:${view}`} fallback={fallback}>
          <TipProvider>{ui}</TipProvider>
        </ErrorBoundary>
      </StrictMode>,
    );
  });
}
