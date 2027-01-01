// 托盘菜单原型自己的开发服务器：根目录是仓库根，所以直接引用 src/ 里的令牌、图标、封印书与字体。
// 运行：npx vite --config design/prototype/v14-tray-menu/vite.config.ts
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const HOME = "/design/prototype/v14-tray-menu/";

/** 根地址是正式程序的页面，离开 Tauri 只会停在加载动画上；这里把它带到原型页。 */
function home(): Plugin {
  return {
    name: "tray-menu-home",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        if (path !== "/" && path !== "/index.html") return next();
        response.statusCode = 302;
        response.setHeader("Location", HOME);
        response.end();
      });
    },
  };
}

export default defineConfig({
  root,
  cacheDir: "node_modules/.vite-v14-tray-menu",
  plugins: [react(), home()],
  clearScreen: false,
  build: { target: "chrome131" },
  server: {
    host: "127.0.0.1",
    port: 1435,
    strictPort: true,
    open: false,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"] },
  },
});
