import { createServer } from "vite";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { art } from "./art.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const port = 14629,
  host = "127.0.0.1";
const sockets = () => execFileSync("ss", ["-H", "-ltnp", "sport = :" + port], { encoding: "utf8" }).trim();
const base = "41a40afc7d9dd808114535515678c30e6657e065";
const files = [
  "src/viewer/ViewerBar.tsx",
  "src/viewer/ViewerShell.tsx",
  "src/viewer/viewer.css",
  "src/pixiv/PixivViewer.tsx",
];
// 可以在原型分支复跑改前组，不重写工作目录。只替换涉及的四份生产文件。
function baseline() {
  const sources = new Map(
    files.map((file) => [resolve(file), execFileSync("git", ["show", base + ":" + file], { encoding: "utf8" })]),
  );
  // viewer.css 由 styles.css 的 @import 交给 PostCSS 读取，未经过 Vite 的模块加载钩子。
  const sheet = "src/viewer/viewer.css";
  const copy = "ux-viewer/base/" + sheet;
  assert.equal(readFileSync(copy, "utf8"), sources.get(resolve(sheet)));
  sources.delete(resolve(sheet));
  const styles = readFileSync("src/styles.css", "utf8");
  const redirected = styles.replace('"./viewer/viewer.css"', '"../' + copy + '"');
  assert.notEqual(redirected, styles);
  sources.set(resolve("src/styles.css"), redirected);
  const used = new Set();
  return {
    plugin: {
      name: "viewer-baseline",
      enforce: "pre",
      load(id) {
        const file = id.split("?")[0];
        if (!sources.has(file)) return;
        used.add(file);
        return sources.get(file);
      },
    },
    check() {
      assert.equal(used.size, sources.size);
    },
  };
}
export async function run(test, phase = process.argv[2]) {
  const original = phase === "before" ? baseline() : null;
  assert.equal(sockets(), "");
  const profile = mkdtempSync(resolve("node_modules/.viewer-profile-"));
  let server, context, pid;
  const diagnostics = { errors: [], missing: [], outside: [], console: [] };
  const controls = {};
  try {
    server = await createServer({
      plugins: original ? [original.plugin] : [],
      configFile: "design/prototype/main-window-material/vite.config.ts",
      server: { host, port, strictPort: true, open: false, hmr: false, watch: null },
      logLevel: "error",
    });
    await server.listen();
    const bound = sockets();
    assert(bound.includes(host + ":" + port) && bound.includes("pid=" + process.pid + ","));
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.CHROMIUM || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
      headless: true,
      locale: "zh-CN",
      timezoneId: "UTC",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      hasTouch: true,
      serviceWorkers: "block",
      args: ["--disable-background-networking", "--disable-component-update"],
    });
    const owned = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" })
      .split("\n")
      .find((l) => l.includes("--user-data-dir=" + profile) && !l.includes("--type="));
    assert(owned?.includes("--headless"));
    pid = Number(owned.trim().split(" ")[0]);
    console.log("Vite", process.pid, "Chromium", context.browser().version(), pid);
    const page = context.pages()[0];
    page.setDefaultTimeout(25000);
    const origin = "http://" + host + ":" + port;
    await context.route("**/*", async (route) => {
      const address = new URL(route.request().url());
      if (address.origin !== origin) {
        diagnostics.outside.push(address.hostname);
        return route.abort();
      }
      if (!address.pathname.startsWith("/sample/")) return route.continue();
      if (await controls.intercept?.(address, route)) return;
      const n = Number(address.pathname.match(/p(\d+)/)?.[1] || 1);
      return route.fulfill({
        contentType: "image/svg+xml",
        body: art(n + (address.pathname.includes("/43/") ? 4 : 0)),
      });
    });
    page.on("console", (m) => {
      if (m.text().includes("no reply for")) diagnostics.missing.push(m.text().split("no reply for ")[1].split(" ")[0]);
      if (!["debug", "info"].includes(m.type())) diagnostics.console.push([m.type(), m.text().slice(0, 130)]);
    });
    page.on("pageerror", (e) => diagnostics.errors.push(e.message));
    const open = async (query = "", width = 1440, height = 900) => {
      await page.setViewportSize({ width, height });
      await page.mouse.move(1, 1);
      await page.goto(origin + "/ux-viewer/?variant=now&" + query);
      await page
        .locator(query.includes("empty") ? ".app-body" : "[data-id=p1]")
        .first()
        .waitFor();
      await page.evaluate(() => document.fonts.ready);
    };
    await test({ page, open, controls, diagnostics });
    original?.check();
    assert.deepEqual(diagnostics, { errors: [], missing: [], outside: [], console: [] });
  } finally {
    console.log(JSON.stringify(diagnostics).slice(0, 1800));
    try {
      await context?.close();
    } finally {
      await server?.close();
      rmSync(profile, { recursive: true, force: true });
      assert.equal(sockets(), "");
      assert(!existsSync(profile));
      if (pid) assert(!existsSync("/proc/" + pid));
      console.log("已核验端口、浏览器进程和临时配置目录清理");
    }
  }
}
