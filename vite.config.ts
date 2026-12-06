import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { PAGES } from "./src/entries/windows";

/** 项目根目录下文件的绝对路径（Windows 上去掉盘符前的斜杠）；构建入口不随当前目录变。 */
const fromRoot = (file: string) =>
  decodeURIComponent(new URL(file, import.meta.url).pathname).replace(/^\/(?=[A-Za-z]:)/, "");

// 开发服务器地址须与 src-tauri/tauri.conf.json 的 build.devUrl 一致。
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"] },
  },
  build: {
    // 运行环境基线（WebView2 131）：与 AGENTS.md 的“Runtime baseline”和 CI 的系统镜像一起改。
    target: "chrome131",
    outDir: "dist",
    // 每个窗口一个页面（#147），由窗口清单 src/entries/windows.ts 给出；共用的模块由打包器拆成公共分块。
    rolldownOptions: {
      input: Object.fromEntries(
        PAGES.map((page) => [page.replace(/\.html$/, ""), fromRoot(page)]),
      ),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    // 页面按语言与窗口取文案（src/i18n/bundles.ts）；测试一开始就装进全部文案，切换语言是同步的。
    setupFiles: ["src/test/setup.ts", "src/test/i18nBundles.ts"],
    // 单个用例常连等几处 findBy；每处最多等 5 秒（src/test/setup.ts），整条用例的上限随之放宽。
    testTimeout: 20000,
    // 让 `?raw` 读到真实样式表（封印书样式与原型的比对测试）；普通 CSS 导入仍为空。
    css: { include: [/\.css\?raw$/] },
  },
});
