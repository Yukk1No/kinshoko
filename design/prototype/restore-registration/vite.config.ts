// #1379 一次性原型：图库恢复好、还没加入图库列表时，三处入口怎样只补这一步。
// 开发：npx vite --config design/prototype/restore-registration/vite.config.ts
// 构建：npx vite build --config design/prototype/restore-registration/vite.config.ts（输出 dist/restore-registration/）
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: here,
  base: "./",
  publicDir: `${root}public`,
  plugins: [react()],
  resolve: { alias: { "/src": `${root}src` } },
  build: { outDir: `${root}dist/restore-registration`, emptyOutDir: true, target: "chrome131", assetsInlineLimit: 100_000_000, cssCodeSplit: false, rollupOptions: { output: { inlineDynamicImports: true } } },
  server: { host: "127.0.0.1", port: 1434, strictPort: true, fs: { allow: [root] } },
});
