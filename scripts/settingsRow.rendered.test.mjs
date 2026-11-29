import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");

function findChromium() {
  const env = process.env.CHROME_PATH ?? process.env.EDGE_PATH;
  if (env && existsSync(env)) return env;
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        ]
      : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"];
  for (const candidate of candidates) {
    if (process.platform === "win32") {
      if (existsSync(candidate)) return candidate;
    } else {
      try {
        const resolved = execFileSync("which", [candidate], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (resolved) return resolved;
      } catch {
        // try next candidate
      }
    }
  }
  return null;
}

const readCss = (rel) => readFileSync(resolve(ROOT, rel), "utf8");

const COMBINED_CSS = `
@layer tokens, base, ui, layout, feature;
@layer tokens { ${readCss("src/styles/tokens.css")} }
@layer base { ${readCss("src/styles/base.css")} }
@layer ui { ${readCss("src/ui/ui.css")}\n${readCss("src/ui/ui-dock.css")}\n${readCss("src/ui/fields.css")} }
@layer feature { ${readCss("src/settings/settings.css")} }
`;

const FIXTURE_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>${COMBINED_CSS}</style></head><body>
<div class="k-dialog k-settings-dialog">
  <section class="k-settings">
    <div class="k-set-body">
      <nav class="k-set-nav"><h2 class="k-title">Settings</h2></nav>
      <div class="k-dialog-height k-set-main">
        <div class="k-set-page">
          <div class="k-set-group"><ul class="k-list k-set-list">
            <li class="k-list-row k-set-row" data-case="diag-recheck">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">重新检查</div></div>
                <div class="k-list-end"><button type="button" class="k-btn is-sm"><span class="k-label">检查</span></button></div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="diag-report">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">诊断报告</div></div>
                <div class="k-list-end">
                  <button type="button" class="k-btn is-sm"><span class="k-label">查看</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">存成文件…</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="diag-runlog">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">运行日志</div></div>
                <div class="k-list-end"><button type="button" role="switch" class="k-switch"><span class="k-switch-thumb"></span></button></div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-safemode">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">安全模式</div></div>
                <div class="k-list-end">
                  <span class="k-keys"><kbd class="k-key">Ctrl</kbd><kbd class="k-key">Shift</kbd><kbd class="k-key">S</kbd></span>
                  <button type="button" role="switch" class="k-switch"><span class="k-switch-thumb"></span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-scope">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">安全模式范围</div></div>
                <div class="k-list-end">
                  <div class="k-seg"><button type="button" class="k-seg-item">敏感</button><button type="button" class="k-seg-item">可疑</button><button type="button" class="k-seg-item">成人</button></div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-scope-en">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">Safe Mode scope</div></div>
                <div class="k-list-end">
                  <div class="k-seg"><button type="button" class="k-seg-item">Sensitive</button><button type="button" class="k-seg-item">Questionable</button><button type="button" class="k-seg-item">Explicit</button></div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="keys-shortcut">
              <div class="k-set-row-main">
                <div class="k-list-text"><div class="k-list-title">截图</div></div>
                <div class="k-list-end">
                  <span class="k-keys"><kbd class="k-key">Ctrl</kbd><kbd class="k-key">Shift</kbd><kbd class="k-key">A</kbd></span>
                  <button type="button" class="k-btn is-sm is-quiet"><span class="k-label">清除</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">修改</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="keys-recording">
              <div class="k-set-row-main">
                <div class="k-list-text"><div class="k-list-title">截图</div></div>
                <div class="k-list-end">
                  <input class="k-key-recorder" placeholder="请按下新的快捷键" />
                  <button type="button" class="k-btn is-sm"><span class="k-label">取消</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-last">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">上次备份</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">2026-11-29 12:00</span>
                  <span class="k-pill is-ok"><span class="k-label">已完成</span></span>
                  <button type="button" class="k-btn is-sm is-primary"><span class="k-label">立即备份</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-app">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">偏好备份</div></div>
                <div class="k-list-end">
                  <button type="button" class="k-btn is-sm"><span class="k-label">恢复</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">导出</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="update-channel">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">更新通道</div></div>
                <div class="k-list-end">
                  <div class="k-seg"><button type="button" class="k-seg-item">稳定版</button><button type="button" class="k-seg-item">测试版</button></div>
                </div>
              </div>
            </li>
          </ul></div>
        </div>
      </div>
    </div>
  </section>
</div>
</body></html>`;

const CDP_RUNNER = `
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const payload = JSON.parse(readFileSync(0, "utf8"));
const profileDir = mkdtempSync(join(tmpdir(), "kinshoko-cdp-"));
const chrome = spawn(
  payload.browserBin,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--user-data-dir=" + profileDir,
    "--remote-debugging-port=0",
    "about:blank",
  ],
  { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
);
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    chrome.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\\/\\/\\S+)/);
      if (match) resolve(match[1]);
    });
    chrome.on("exit", (code) => reject(new Error("browser exited (" + code + "): " + stderr)));
  });
  const port = new URL(wsUrl).port;
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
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
  const { frameTree } = await send("Page.getFrameTree");
  await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: payload.html });
  const results = [];
  for (const vp of payload.viewports) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const res = await send("Runtime.evaluate", {
      returnByValue: true,
      expression: \`(() => {
        const list = document.querySelector(".k-set-list");
        const lr = list.getBoundingClientRect();
        const rows = [...document.querySelectorAll(".k-set-row")].map((row) => {
          const text = row.querySelector(".k-list-text");
          const end = row.querySelector(".k-list-end");
          const controls = [...end.children];
          const maxRight = Math.max(...controls.map((c) => c.getBoundingClientRect().right));
          const minLeft = Math.min(...controls.map((c) => c.getBoundingClientRect().left));
          const minControlWidth = Math.min(...controls.map((c) => c.getBoundingClientRect().width));
          return {
            name: row.dataset.case,
            overflowRight: Math.round((maxRight - lr.right) * 10) / 10,
            overflowLeft: Math.round((lr.left - minLeft) * 10) / 10,
            wrapped: end.getBoundingClientRect().top >= text.getBoundingClientRect().bottom - 1,
            minControlWidth: Math.round(minControlWidth),
          };
        });
        return { listScrollOverflow: list.scrollWidth - list.clientWidth, rows };
      })()\`,
    });
    results.push({ label: vp.label, ...res.result.value });
  }
  await send("Browser.close").catch(() => {});
  ws.close();
  process.stdout.write(JSON.stringify(results));
} finally {
  if (chrome.exitCode === null) {
    chrome.kill();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      chrome.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  try {
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows Edge helper processes can briefly hold temp profile files after exit.
  }
}
`;

const VIEWPORTS = [
  { label: "1280x800 @ 200%", width: 640, height: 400, narrow: true },
  { label: "1106x1093 @ 200%", width: 553, height: 546, narrow: true },
  { label: "1024x768 @ 200%", width: 512, height: 384, narrow: true },
  { label: "1280x800 @ 175%", width: 731, height: 457, narrow: true },
  { label: "1280x800 @ 150%", width: 853, height: 533, narrow: false },
  { label: "1280x800 @ 100%", width: 1280, height: 800, narrow: false },
];

const browserBin = findChromium();

describe.skipIf(!browserBin)("settings row rendered geometry at 200% scale", () => {
  let measured = null;

  function getMeasurements() {
    if (measured) return measured;
    const raw = execFileSync(process.execPath, ["--input-type=module", "-e", CDP_RUNNER], {
      input: JSON.stringify({ browserBin, html: FIXTURE_HTML, viewports: VIEWPORTS }),
      encoding: "utf8",
      timeout: 25000,
    });
    const list = JSON.parse(raw);
    measured = new Map(list.map((entry) => [entry.label, entry]));
    return measured;
  }

  it.each(VIEWPORTS.filter((v) => v.narrow).map((v) => [v.label]))(
    "keeps every trailing control inside the card edge at %s",
    (label) => {
      const result = getMeasurements().get(label);
      const clipped = result.rows.filter((r) => r.overflowRight > -1 || r.overflowLeft > -1 || r.minControlWidth <= 0);
      expect(clipped).toEqual([]);
      expect(result.listScrollOverflow).toBeLessThanOrEqual(1);
    },
  );

  it.each(VIEWPORTS.filter((v) => !v.narrow).map((v) => [v.label]))(
    "preserves single-line horizontal layout without clipping at %s",
    (label) => {
      const result = getMeasurements().get(label);
      expect(result.listScrollOverflow).toBeLessThanOrEqual(1);
      const clippedOrWrapped = result.rows.filter((r) => r.overflowRight > -1 || r.wrapped);
      expect(clippedOrWrapped).toEqual([]);
    },
  );
});
