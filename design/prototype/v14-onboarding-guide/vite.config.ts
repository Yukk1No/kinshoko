// 新手教程原型（V1.4，教学版）自己的开发服务器。根目录是仓库根，原型直接引用 src/ 里的真实组件与样式表。
// 运行：node design/prototype/v14-onboarding-guide/start.mjs（先打包再打开，页面开得快）
// 改代码时：npx vite --config design/prototype/v14-onboarding-guide/vite.config.ts
import { createReadStream, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const art = fileURLToPath(new URL("./art/", import.meta.url));
const HOME = "/design/prototype/v14-onboarding-guide/";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * 图片地址：`/__thumb/<图库>/<图>/<档位>` 与 `/__capture/<图>` 先找页面传上来的图，再找示例图。
 * 传上来的图只放在这个进程的内存里；页面自己在浏览器里留了一份，服务器重启后由页面补传。
 */
function pictures(): Plugin {
  const uploads = new Map<string, { type: string; bytes: Buffer }>();
  const serve = (middlewares: Connect.Server) => {
      middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        const path = url.pathname;
        if (path === "/" || path === "/index.html") {
          response.statusCode = 302;
          response.setHeader("Location", HOME + url.search);
          return response.end();
        }
        const upload = /^\/__blob\/([\w-]+)$/.exec(path)?.[1];
        if (upload) {
          if (request.method === "PUT") {
            const parts: Buffer[] = [];
            request.on("data", (part: Buffer) => parts.push(part));
            request.on("end", () => {
              uploads.set(upload, { type: String(request.headers["content-type"]), bytes: Buffer.concat(parts) });
              response.statusCode = 204;
              response.end();
            });
            return;
          }
          const kept = uploads.get(upload);
          response.statusCode = kept ? 200 : 404;
          if (kept) response.setHeader("Content-Type", kept.type);
          return response.end(request.method === "HEAD" ? undefined : kept?.bytes);
        }
        // 冻结的屏幕：替身里截图窗口是透明的，底下就是画面本身。
        if (path.startsWith("/__capture/screen/")) {
          response.setHeader("Content-Type", "image/png");
          response.setHeader("Cache-Control", "no-store");
          return response.end(PIXEL);
        }
        const id = /^\/__thumb\/[^/]+\/([\w-]+)(\/|$)/.exec(path)?.[1] ?? /^\/__capture\/([\w-]+)(\/|$)/.exec(path)?.[1];
        if (!id) return next();
        // 图的编号是“随机段-文件编号”，文件编号才对得上图。
        const file = id.slice(id.lastIndexOf("-") + 1);
        const kept = uploads.get(file);
        if (kept) {
          response.setHeader("Content-Type", kept.type);
          return response.end(kept.bytes);
        }
        const sample = `${art}${file}.webp`;
        if (!existsSync(sample)) {
          response.statusCode = 404;
          return response.end();
        }
        response.setHeader("Content-Type", "image/webp");
        response.setHeader("Cache-Control", "max-age=3600");
        createReadStream(sample).pipe(response);
      });
  };
  return {
    name: "guide-pictures",
    configureServer: (server) => serve(server.middlewares),
    configurePreviewServer(server) {
      serve(server.middlewares);
      // 打包后的页面也从源码目录取插画，不另拷一份。
      server.middlewares.use((request, response, next) => {
        const name = /\/art\/([\w-]+\.webp)$/.exec(new URL(request.url ?? "/", "http://localhost").pathname)?.[1];
        if (!name || !existsSync(art + name)) return next();
        response.setHeader("Content-Type", "image/webp");
        response.setHeader("Cache-Control", "max-age=3600");
        createReadStream(art + name).pipe(response);
      });
    },
  };
}

export default defineConfig({
  root,
  cacheDir: "node_modules/.vite-v14-onboarding-guide",
  plugins: [react(), pictures()],
  clearScreen: false,
  build: {
    target: "chrome131",
    outDir: "node_modules/.v14-onboarding-guide",
    emptyOutDir: true,
    copyPublicDir: true,
    chunkSizeWarningLimit: 4000,
    reportCompressedSize: false,
    rollupOptions: { input: ["index", "window", "capture", "menu"].map((page) => `${art}../${page}.html`) },
  },
  preview: { host: "127.0.0.1", port: 1435, strictPort: false, open: process.env.NO_OPEN ? false : "/" },
  optimizeDeps: {
    entries: [`${art}../index.html`, `${art}../window.html`, `${art}../capture.html`, `${art}../menu.html`],
  },
  server: {
    host: "127.0.0.1",
    port: 1435,
    strictPort: false,
    open: process.env.NO_OPEN ? false : "/",
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"] },
    warmup: { clientFiles: [`${art}../app/window.tsx`, `${art}../host/main.tsx`] },
  },
});
