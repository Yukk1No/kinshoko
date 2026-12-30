// 订阅画师页的样本服务器：正式程序的界面加已登录的样本后端（backend.ts）。
// 运行：npx vite --config design/prototype/pixiv-artists/vite.config.ts，再打开 http://127.0.0.1:1432/design/prototype/pixiv-artists/
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const cache = join(root, "node_modules/.cache/pixiv-artists");
const run = promisify(execFile);
const pending = new Map<string, Promise<string>>();

/** 克利夫兰艺术博物馆的 CC0 藏品，第一次用到时下载到 node_modules/.cache，不进仓库。 */
function download(id: string): Promise<string> {
  const file = join(cache, `${id}.jpg`);
  if (existsSync(file)) return Promise.resolve(file);
  let job = pending.get(id);
  if (!job) {
    mkdirSync(cache, { recursive: true });
    const part = `${file}.part`;
    const url = `https://openaccess-cdn.clevelandart.org/${id}/${id}_web.jpg`;
    job = run("curl", ["-sfL", "-m", "40", "-o", part, url]).then(() => {
      renameSync(part, file);
      return file;
    });
    pending.set(id, job);
    job.catch(() => pending.delete(id));
  }
  return job;
}

/** JPEG 的宽高（SOF 段）。 */
function size(bytes: Buffer): [number, number] {
  let at = 2;
  while (at < bytes.length) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return [900, 900];
}

/** `/__pximg/<藏品号>/work` 去掉扫描的纸边；`/__pximg/<藏品号>/face/<x>,<y>,<边长>` 按宽的百分比裁一块当头像。 */
function works(): Plugin {
  return {
    name: "artist-works",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const match = /^\/__pximg\/([\w.]+)\/(work|face\/([\d.]+),([\d.]+),([\d.]+))$/.exec(request.url ?? "");
        if (!match) return next();
        try {
          const bytes = readFileSync(await download(match[1]));
          const [w, h] = size(bytes);
          const box = match[3]
            ? [Number(match[3]), Number(match[4]), Number(match[5]), Number(match[5])].map((n) => (n * w) / 100)
            : [w * 0.05, h * 0.04, w * 0.9, h * 0.92];
          response.setHeader("Content-Type", "image/svg+xml");
          response.setHeader("Cache-Control", "max-age=3600");
          response.end(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${box[2]}" height="${box[3]}" viewBox="${box.join(" ")}"><image width="${w}" height="${h}" href="data:image/jpeg;base64,${bytes.toString("base64")}"/></svg>`,
          );
        } catch {
          response.statusCode = 404;
          response.end();
        }
      });
    },
  };
}

export default defineConfig({
  root,
  plugins: [react(), works()],
  clearScreen: false,
  server: { host: "127.0.0.1", port: 1432, strictPort: true, open: false, watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"] } },
});
