// Pass the path to a Chromium executable after exporting the Rust fixture to .wall-run/cards.json.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { link, mkdtemp, readFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build, preview } from "vite";

const [, , executable] = process.argv;
if (!executable) throw new Error("Expected a browser executable");
const profile = await mkdtemp(resolve(".wall-run", "browser-"));
let server, browser, exited, ws;
try {
  const outDir = join(profile, "site");
  await build({
    logLevel: "error",
    publicDir: false,
    resolve: { alias: { "react-dom/client": "react-dom/profiling" } },
    build: { outDir, rollupOptions: { input: "benchmarks/wall/index.html" } },
  });
  await link(resolve(".wall-run/cards.json"), join(outDir, "cards.json"));
  server = await preview({
    logLevel: "error",
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  const url = new URL("benchmarks/wall/index.html", server.resolvedUrls.local[0]).href;
  browser = spawn(
    executable,
    [
      "--headless",
      "--disable-extensions",
      "--no-first-run",
      "--remote-debugging-port=0",
      "--enable-precise-memory-info",
      "--js-flags=--expose-gc",
      "--window-size=1400,900",
      "--user-data-dir=" + profile,
      url,
    ],
    { stdio: "ignore", windowsHide: true },
  );
  exited = once(browser, "exit");
  exited.catch(() => {});
  const deadline = Date.now() + 90_000;
  let page;
  while (!page && Date.now() < deadline) {
    if (browser.exitCode !== null || !browser.pid) throw new Error("Browser exited before the benchmark started");
    const port = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    if (port) {
      const pages = await fetch("http://127.0.0.1:" + port.split(/\r?\n/)[0] + "/json/list").then((r) => r.json());
      page = pages.find((p) => p.url === url);
    }
    if (!page) await delay(200);
  }
  if (!page) throw new Error("Benchmark page did not start");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await once(ws, "open");
  let id = 0;
  const evaluate = (expression) =>
    new Promise((resolve, reject) => {
      const request = ++id;
      const onMessage = ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.id !== request) return;
        ws.removeEventListener("message", onMessage);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result.result.value);
      };
      ws.addEventListener("message", onMessage);
      ws.send(JSON.stringify({ id: request, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    });
  let results;
  while (!results && Date.now() < deadline) {
    results = await evaluate(
      "document.title === 'wall benchmark complete' && document.querySelector('pre').textContent",
    );
    if (!results) await delay(250);
  }
  if (!results) throw new Error("Benchmark did not finish");
  console.log(results);
} finally {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id: 9999, method: "Browser.close" }));
  else browser?.kill();
  await exited?.catch(() => {});
  await server?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
