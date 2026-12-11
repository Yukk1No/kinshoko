// #1145 一次性原型：硬盘没插时，备份设置里也看得到那个图库能恢复到哪天。
// 开发：npx vite --config design/prototype/backup-restore-points/vite.config.ts
// 构建：npx vite build --config design/prototype/backup-restore-points/vite.config.ts（输出 dist/backup-restore-points/）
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
  build: { outDir: `${root}dist/backup-restore-points`, emptyOutDir: true, target: "chrome131", assetsInlineLimit: 100_000_000, cssCodeSplit: false, rollupOptions: { output: { inlineDynamicImports: true } } },
  server: { host: "127.0.0.1", port: 1433, strictPort: true, fs: { allow: [root] } },
});
