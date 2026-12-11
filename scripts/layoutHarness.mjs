// 无头排版测试（scripts/*.layout.test.mjs、*.rendered.test.mjs）共用的部分：找浏览器、用隔离的用户目录启动并在结束时
// 删掉临时目录、读回探针结果、按应用的样式入口拼样式。各测试只写自己的 fixture、探针和断言；启动方式（--dump-dom、CDP、
// 先用 vite 打包再用 iframe 并排跑）由测试自己选，这里不合成一个 runner。
// 只用 Node 自带的模块：settingsRow.rendered 在单独的 node 进程里按文件 URL 导入 openCdp。
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

export const ROOT = resolve(import.meta.dirname, "..");

/** 主窗口的样式入口。 */
export const MAIN_STYLES = "src/styles.css";
/** 截图框选与钉图菜单窗口共用的样式入口。 */
export const DESKTOP_STYLES = "src/entries/desktop.css";

/** 单次启动的时限。用到浏览器的用例把自己的时限设得比它长（60 秒），超时时报的是启动超时。 */
export const LAUNCH_TIMEOUT = 45_000;

// 临时目录都用这一个前缀：误在本机跑了无头测试，按它就能找全留下的目录。
const TEMP_PREFIX = "kinshoko-cdp-";

// ---- 找浏览器 ----

// 偏好顺序只在这里定：先看环境变量 CHROME_PATH、EDGE_PATH，再找 Chrome（含 Chromium），最后才用 Edge。
// CI（ubuntu-latest）用的是 PATH 上的 google-chrome。Edge 排在最后：它的辅助进程在浏览器退出后还会占着临时用户目录（#926），
// 而且无头 Edge 即使用全新的用户目录，也会按 Windows 账号登录并同步扩展。
const CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "msedge",
  "microsoft-edge",
];

function findBrowser() {
  for (const bin of CANDIDATES) {
    if (!bin) continue;
    if (bin.includes("/") || bin.includes("\\")) {
      if (existsSync(bin)) return bin;
      continue;
    }
    try {
      const found = execFileSync(process.platform === "win32" ? "where" : "which", [bin], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
        .trim()
        .split(/\r?\n/)[0];
      if (found) return found;
    } catch {
      // 不在 PATH 上，试下一个。
    }
  }
  return null;
}

/** 找到的浏览器；没有时为 null。 */
export const BROWSER = findBrowser();

/**
 * 用作测试的开关：有浏览器时为真。CI 上找不到浏览器直接报错，免得整份测试静静跳过还显示通过；
 * 本机没装 Chrome 或 Edge 时照旧跳过。
 */
export function browserAvailable() {
  if (BROWSER === null && process.env.CI)
    throw new Error("No Chromium-based browser found on CI: set CHROME_PATH or install Chrome");
  return BROWSER !== null;
}

// ---- 隔离启动 ----

/** 每次启动都用自己的临时用户目录，跳过首次运行、默认浏览器检查和扩展（#926）。 */
function launchArgs(profile) {
  return [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    `--user-data-dir=${profile}`,
  ];
}

function requireBrowser() {
  if (BROWSER === null) throw new Error("No Chromium-based browser found for rendered layout test");
  return BROWSER;
}

/** Edge 的辅助进程在浏览器退出后可能还短暂占着用户目录里的文件；删不掉就留给系统清理。 */
function removeTempDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // 见上。
  }
}

/**
 * 用 --dump-dom 打开页面 `html`，返回浏览器排完版、跑完脚本后的 DOM 文本。
 * `files` 是与页面放在同一目录的其他文件（样式表、iframe 页），页面按相对路径引用。
 * 异步启动并限时，几次启动可以同时进行；结束后删掉临时目录。不用同步启动：CI 上有过一次启动卡了二十多秒，
 * 同步调用期间 vitest 的超时打断不了（#926）。
 */
export async function dumpDom(html, { files = {}, windowSize, virtualTimeBudget, timeout = LAUNCH_TIMEOUT } = {}) {
  const browser = requireBrowser();
  const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  try {
    const page = join(dir, "page.html");
    writeFileSync(page, html, "utf8");
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, "utf8");
    const args = launchArgs(join(dir, "profile"));
    if (windowSize) args.push(`--window-size=${windowSize[0]},${windowSize[1]}`);
    if (virtualTimeBudget) args.push(`--virtual-time-budget=${virtualTimeBudget}`);
    args.push("--dump-dom", pathToFileURL(page).href);
    const { stdout } = await promisify(execFile)(browser, args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout,
    });
    return stdout;
  } finally {
    removeTempDir(dir);
  }
}

/**
 * 启动带调试端口的无头浏览器（同样隔离），连上它打开的空白页，返回 `send(method, params)` 与 `close()`。
 * 在普通 node 进程里用：vitest 跑这些测试时是 jsdom 环境，全局的 WebSocket 不是 Node 的。
 * `close()` 关掉浏览器并删掉临时目录；出错时也要调用。
 */
export async function openCdp() {
  const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const browser = spawn(
    requireBrowser(),
    [...launchArgs(join(dir, "profile")), "--remote-debugging-port=0", "about:blank"],
    {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  let ws = null;
  let reqId = 0;
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++reqId;
      const onMessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id !== id) return;
        ws.removeEventListener("message", onMessage);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result ?? {});
      };
      ws.addEventListener("message", onMessage);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const close = async () => {
    if (ws) {
      await send("Browser.close").catch(() => {});
      ws.close();
    }
    if (browser.exitCode === null) {
      browser.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browser.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    removeTempDir(dir);
  };
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let stderr = "";
      browser.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
        const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) resolve(match[1]);
      });
      browser.on("error", reject);
      browser.on("exit", (code) => reject(new Error(`browser exited (${code}): ${stderr}`)));
    });
    const port = new URL(wsUrl).port;
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    });
    ws = socket;
    return { send, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// ---- 读回探针 ----

/** --dump-dom 序列化文本节点时转义的字符，换回原样；`&amp;` 放最后，免得把转义过的 `&lt;` 再换一次。 */
const decodeText = (text) =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&nbsp;", "\u00a0")
    .replaceAll("&amp;", "&");

/** 读回探针：页面脚本把结果的 JSON 写进 `<pre id>`，从 dumpDom 返回的 DOM 里取出并解析。 */
export function readProbe(dom, id = "out") {
  const text = dom.match(new RegExp(`<pre id="${id}">([\\s\\S]*?)</pre>`))?.[1];
  if (!text) throw new Error(`The rendered page wrote no result into <pre id="${id}">`);
  return JSON.parse(decodeText(text));
}

// ---- 按应用的样式入口拼样式 ----

const LAYER_NAMES = "tokens|base|ui|layout|feature";

/**
 * 样式入口（相对仓库根）导入的样式表与层，按导入次序；路径相对仓库根，如 `src/ui/ui.css`。
 * 写法与 src/styles/layers.styles.test.ts 守着的一致：每条 `@import` 都带 `layer(...)`。
 */
export function entryImports(entry) {
  const css = readFileSync(join(ROOT, entry), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const imports = [...css.matchAll(new RegExp(`@import "(\\.{1,2}/[^"]+)" layer\\((${LAYER_NAMES})\\);`, "g"))].map(
    ([, spec, layer]) => ({ path: posix.join(posix.dirname(entry), spec), layer }),
  );
  if (imports.length !== (css.match(/@import\b/g) ?? []).length)
    throw new Error(`${entry}: every @import must name one of the layers ${LAYER_NAMES}`);
  return imports;
}

/** 把 base.css 里 /fonts/ 下的字体换成 data: URL：页面从 file:// 打开，绝对路径 /fonts/ 找不到文件。 */
const inlineFontUrls = (css) =>
  css.replaceAll(/url\("\/fonts\/(.*?)"\)/g, (_, font) => {
    const data = readFileSync(join(ROOT, "public/fonts", font)).toString("base64");
    return `url("data:font/woff2;base64,${data}")`;
  });

/**
 * 按应用的样式入口拼出一段可以放进 `<style>` 的样式：先写入口的层声明，再把样式表按入口里的次序各包进它的层，
 * 所以层的优先级和同层的先后都与应用一致。
 * `sheets` 是相对仓库根的路径，可以只取入口的一部分，列的次序无关紧要；入口没导入的样式表会报错。不传就取整个入口。
 * `entry` 默认是主窗口的 src/styles.css。`inlineFonts` 让页面用上应用的字体（默认用系统的后备字体）。
 * 测试自己的布置样式不进层，放在后面，会盖过所有应用样式。
 */
export function appStyles(sheets, { entry = MAIN_STYLES, inlineFonts = false } = {}) {
  const imports = entryImports(entry);
  const wanted = new Set(sheets ?? imports.map(({ path }) => path));
  const missing = [...wanted].filter((path) => !imports.some((sheet) => sheet.path === path));
  if (missing.length > 0) throw new Error(`${entry} does not import ${missing.join(", ")}`);
  const declaration = readFileSync(join(ROOT, entry), "utf8").match(/@layer [^;{]+;/)?.[0];
  if (!declaration) throw new Error(`${entry} declares no layer order`);
  const read = (path) => {
    const css = readFileSync(join(ROOT, path), "utf8");
    return inlineFonts ? inlineFontUrls(css) : css;
  };
  return [
    declaration,
    ...imports.filter(({ path }) => wanted.has(path)).map(({ path, layer }) => `@layer ${layer} {\n${read(path)}\n}`),
  ].join("\n");
}
