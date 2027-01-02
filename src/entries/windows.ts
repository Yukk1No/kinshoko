// 窗口清单（#147）：每个 WebView 窗口打开哪个页面、页面上的 `data-view`、核心建窗口时预先写给页面哪些值。
// Rust 侧的同一张表在 src-tauri/src/shell/window_pages.rs；src/entries/windows.guard.test.ts 核对两边、
// src-tauri/capabilities 与根目录的 HTML 页面一致。vite.config.ts 也读这张表决定构建哪些页面，
// 所以这个文件不导入任何模块。钉图是原生窗口，不在表里（ADR 0013）。

/** 核心预先写给页面的值：`uiScale` 是 `window.__KINSHOKO_UI_SCALE__`，`lang` 是 `window.__KINSHOKO_INTERFACE_LANG__`。 */
export type WindowSeed = "uiScale" | "lang";

export interface WindowPage {
  /** Tauri 的窗口标签，与 capabilities 里的 `windows` 一致。 */
  readonly label: string;
  /** 根目录下的页面文件。 */
  readonly html: string;
  /** 页面 `<html data-view>` 的值；同一页面上的变体由 `query` 的 `view` 参数给出。 */
  readonly view: string;
  /** 同一页面上的变体：还原度门槛实验借主窗口的页面，按 `?view=` 动态加载自己的界面。 */
  readonly query?: string;
  readonly seeds: readonly WindowSeed[];
}

export const WINDOWS = [
  { label: "guide", html: "guide.html", view: "guide", seeds: ["lang"] },
  { label: "main", html: "index.html", view: "main", seeds: ["uiScale", "lang"] },
  { label: "capture", html: "capture.html", view: "capture", seeds: ["lang"] },
  { label: "desktop-menu", html: "desktop-menu.html", view: "desktop-menu", seeds: ["lang"] },
  {
    label: "fidelity-gate",
    html: "index.html",
    view: "fidelity-gate",
    query: "view=fidelity-gate",
    seeds: ["lang"],
  },
] as const satisfies readonly WindowPage[];

export type WindowView = (typeof WINDOWS)[number]["view"];

/** 要构建的页面文件，每个一次。 */
export const PAGES: readonly string[] = [...new Set(WINDOWS.map((w) => w.html))];
