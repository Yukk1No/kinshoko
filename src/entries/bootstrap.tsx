// 每个页面入口共用的启动步骤（#147）：主窗口（src/main.tsx）、截图框选窗口（./capture.tsx）与钉图菜单窗口
// （./desktop-menu.tsx）各是一个页面，启动时都走这里。窗口与页面的对应见 ./windows.ts。
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { followInterfaceLanguage } from "../i18n";
import { recordUncaughtErrors } from "../runLog";
import { blockBrowserMenu } from "../ui/browserMenu";
import { TipProvider } from "../ui/Tip";
import { WINDOWS, type WindowView } from "./windows";

/**
 * 这个页面是哪种窗口。页面文件在 `<html data-view>` 里写定；借主窗口页面的变体（还原度门槛实验，
 * `?view=fidelity-gate`）按查询参数改写它，样式与脚本都按这个值区分窗口。
 */
export function pageView(): WindowView {
  const root = document.documentElement;
  const variant = new URLSearchParams(location.search).get("view");
  const page = WINDOWS.find((w) => w.view === variant) ?? WINDOWS.find((w) => w.view === root.dataset.view);
  const view = page?.view ?? "main";
  root.dataset.view = view;
  return view;
}

/** 每种窗口启动时都做的事。 */
export function startWindow(): void {
  // 不弹 WebView 自带的浏览器菜单（#229）。
  blockBrowserMenu(window);
  // 跟着核心的界面语言，切换后立即更新（#354）。
  followInterfaceLanguage();
  // 没有接住的错误记进运行日志（#219）。
  recordUncaughtErrors(window);
}

/** 把窗口的界面渲染进页面的 `#root`。 */
export function mount(ui: ReactNode): void {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <TipProvider>{ui}</TipProvider>
    </StrictMode>,
  );
}
