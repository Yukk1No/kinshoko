// #737 订阅页原型自己的开发服务器与打包：根目录是仓库根，原型直接引用 src/ 里的真实组件与样式表。
// 运行：npx vite --config design/prototype/subscriptions-737/vite.config.ts
// 打包成一个 HTML：npx vite build --config design/prototype/subscriptions-737/vite.config.ts
// 一次性代码，不进正式程序；正式程序的源码不改，下面的 protoHooks 只在这个原型的构建里给几处留口子。
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));

/** 在真实组件里留几个原型口子（只在这份构建里，源文件不动）。找不到要替换的原文时直接报错，免得原型悄悄失效。 */
function protoHooks(): Plugin {
  const edits: Record<string, [string, string][]> = {
    "src/wall/WallCard.tsx": [
      [
        "      {/* 来源按钮是卡片选项的兄弟",
        "      {(globalThis as any).__protoCardExtra?.(card, b, trayPage, corner)}\n      {/* 来源按钮是卡片选项的兄弟",
      ],
    ],
    "src/viewer/Viewer.tsx": [
      [
        "const viewerTools = viewerDockItems(background, inspectorOpen, flipped);",
        "const viewerTools = (globalThis as any).__protoDock ? (globalThis as any).__protoDock(card, background, inspectorOpen, flipped) : viewerDockItems(background, inspectorOpen, flipped);",
      ],
      [
        "  const tool = (id: string, member?: string) => {\n",
        "  const tool = (id: string, member?: string) => {\n    if ((globalThis as any).__protoTool?.(id, card)) return;\n",
      ],
      ['"viewer.cropMode": toggleSelecting,', '"viewer.cropMode": (globalThis as any).__protoDock ? () => {} : toggleSelecting,'],
      ['"viewer.pin": () => pin(null),', '"viewer.pin": (globalThis as any).__protoDock ? () => {} : () => pin(null),'],
      [
        "        <ViewerMenu\n          pin={pin}",
        "        {(globalThis as any).__protoViewerMenu ? (globalThis as any).__protoViewerMenu(card, { reset, flipped, toggleFlip, background, setBackground, inspectorOpen, onToggleInspector }) : <ViewerMenu\n          pin={pin}",
      ],
      ["          onTrash={onTrash}\n        />\n      </ContextMenu.Root>", "          onTrash={onTrash}\n        />}\n      </ContextMenu.Root>"],
    ],
    "src/subscriptions/SubscriptionSection.tsx": [
      ['import { SubscriptionsMain } from "../pixiv/SubscriptionsMain";', 'import { ProtoMain as SubscriptionsMain } from "../../design/prototype/subscriptions-737/ProtoMain";'],
    ],
  };
  return {
    name: "proto-737-hooks",
    enforce: "pre",
    transform(code, id) {
      const file = id.replaceAll("\\", "/").split("?")[0];
      for (const [path, list] of Object.entries(edits)) {
        if (!file.endsWith(path)) continue;
        let out = code;
        for (const [from, to] of list) {
          if (!out.includes(from)) throw new Error(`[proto-737] ${path} 里找不到：${from.slice(0, 60)}`);
          out = out.replace(from, to);
        }
        return out;
      }
    },
  };
}

/** 根地址直接进原型页。 */
function home(): Plugin {
  return {
    name: "proto-737-home",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        if (path !== "/" && path !== "/index.html") return next();
        response.statusCode = 302;
        response.setHeader("Location", "/design/prototype/subscriptions-737/");
        response.end();
      });
    },
  };
}

export default defineConfig({
  root,
  base: "./",
  plugins: [protoHooks(), react(), home()],
  clearScreen: false,
  server: { host: "127.0.0.1", port: 1437, strictPort: true, open: false, watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**", "**/work/**"] } },
  build: {
    target: "chrome131",
    outDir: `${here}dist`,
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: { input: `${here}index.html`, output: { inlineDynamicImports: true } },
  },
});
