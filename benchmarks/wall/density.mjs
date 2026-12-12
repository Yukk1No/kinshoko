// From the repo root: node benchmarks/wall/density.mjs <chromium-executable> <evidence-directory> [layout-ref]
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { isAbsolute, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";

const [executable, evidenceDir, layoutRef] = process.argv.slice(2);
if (!executable || !evidenceDir) throw new Error("Expected a browser executable and an existing evidence directory");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const revision = git("rev-parse", "--verify", "--end-of-options", `${layoutRef ?? "HEAD"}^{commit}`).trim();
// Compare the two production modules changed by the optimization without switching worktrees or dependencies.
const baseModules = new Map(
  layoutRef
    ? ["src/wall/core/layout.ts", "src/wall/core/MasonryWall.tsx"].map((path) => [path, git("show", `${revision}:${path}`)])
    : [],
);
const evidence = await realpath(evidenceDir);
const profile = await mkdtemp(join(evidence, "density-browser-"));
const childPath = relative(evidence, await realpath(profile));
if (isAbsolute(childPath) || !/^density-browser-[a-z\d]+$/i.test(childPath)) throw new Error("Unexpected profile path");

let finish;
const result = new Promise((resolve) => {
  finish = resolve;
});
const server = createServer(async (request, response) => {
  switch (request.url) {
    case "/":
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/bench.js"></script>',
      );
      break;
    case "/bench.js":
      response.setHeader("content-type", "text/javascript; charset=utf-8");
      response.end(await readFile(join(profile, "site", "bench.js")));
      break;
    case "/result": {
      let body = "";
      for await (const chunk of request) body += chunk;
      response.end();
      finish(JSON.parse(body));
      break;
    }
    default:
      response.writeHead(404).end();
  }
});

let browser;
let exited;
async function closeBrowser() {
  if (!browser?.pid || browser.exitCode !== null || browser.signalCode !== null) return;
  try {
    const [debugPort] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/);
    const { webSocketDebuggerUrl } = await fetch(`http://127.0.0.1:${debugPort}/json/version`, {
      signal: AbortSignal.timeout(1500),
    }).then((response) => response.json());
    const socket = new WebSocket(webSocketDebuggerUrl);
    try {
      await Promise.race([
        once(socket, "open"),
        delay(1500, undefined, { ref: false }).then(() => { throw new Error("Could not connect to browser"); }),
      ]);
      socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      await Promise.race([exited, delay(1500, undefined, { ref: false })]);
    } finally {
      socket.close();
    }
  } finally {
    if (browser.exitCode === null && browser.signalCode === null) browser.kill();
    await exited;
  }
}

try {
  await build({
    configFile: false,
    logLevel: "error",
    oxc: { jsx: { runtime: "automatic" } },
    publicDir: false,
    plugins: [{
      name: "wall-density-baseline",
      enforce: "pre",
      load(id) {
        return baseModules.get(relative(process.cwd(), id).replaceAll("\\", "/"));
      },
    }],
    build: {
      target: "chrome131",
      outDir: join(profile, "site"),
      rolldownOptions: {
        input: "benchmarks/wall/density.tsx",
        output: { entryFileNames: "bench.js", codeSplitting: false },
      },
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/`;
  browser = spawn(
    executable,
    [
      "--headless",
      "--disable-extensions",
      "--disable-background-networking",
      "--no-first-run",
      "--remote-debugging-port=0",
      "--window-size=1400,950",
      `--user-data-dir=${profile}`,
      url,
    ],
    { stdio: "ignore", windowsHide: true },
  );
  exited = once(browser, "exit");
  if (!browser.pid) await exited;
  console.error(`Browser PID ${browser.pid}, ${url}, profile ${childPath}`);
  const measurements = await Promise.race([
    result,
    exited.then(([code]) => { throw new Error(`Browser stopped before reporting (${code})`); }),
    delay(40_000, undefined, { ref: false }).then(() => { throw new Error("Benchmark timed out"); }),
  ]);
  if (measurements.error) throw new Error(measurements.error);
  console.log(JSON.stringify({ revision, source: layoutRef ? "layout ref" : "working tree", ...measurements }, null, 2));
} finally {
  try {
    await closeBrowser();
  } finally {
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    if (browser?.pid) console.error(`Browser PID ${browser.pid} exited; profile ${childPath} removed`);
  }
}
