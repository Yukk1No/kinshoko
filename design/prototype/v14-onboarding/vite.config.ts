// 新手教程原型（V1.4）自己的开发服务器：根目录是仓库根，原型直接引用 src/ 里的真实组件与样式表。
// 运行：npx vite --config design/prototype/v14-onboarding/vite.config.ts
import { createReadStream, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const art = fileURLToPath(new URL("./art/", import.meta.url));
const HOME = "/design/prototype/v14-onboarding/";

/** 正式程序的缩略图地址 `/__thumb/<图库>/<图>/<档位>` 回示例图；根地址带到原型页。 */
function samples(): Plugin {
  return {
    name: "onboarding-samples",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        if (path === "/" || path === "/index.html") {
          response.statusCode = 302;
          response.setHeader("Location", HOME);
          return response.end();
        }
        const id = /^\/__thumb\/[^/]+\/(a\d+)(\/|$)/.exec(path)?.[1];
        if (!id || !existsSync(`${art}${id}.webp`)) return next();
        response.setHeader("Content-Type", "image/webp");
        createReadStream(`${art}${id}.webp`).pipe(response);
      });
    },
  };
}

export default defineConfig({
  root,
  cacheDir: "node_modules/.vite-v14-onboarding",
  plugins: [react(), samples()],
  clearScreen: false,
  build: { target: "chrome131" },
  server: {
    host: "127.0.0.1",
    port: 1434,
    strictPort: true,
    open: false,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"] },
  },
});
