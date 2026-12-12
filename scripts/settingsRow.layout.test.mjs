import { describe, expect, it } from "vitest";
import { appStyles, browserAvailable, dumpDom, LAUNCH_TIMEOUT, readProbe } from "./layoutHarness.mjs";

// 按主窗口样式入口的层与次序拼（layoutHarness.mjs 的 appStyles）。
const STYLES = appStyles([
  "src/styles/tokens.css",
  "src/styles/tokens-materials.css",
  "src/styles/base.css",
  "src/ui/ui.css",
  "src/ui/ui-dock.css",
  "src/ui/fields.css",
  "src/settings/settings.css",
]);

async function measureAtViewport(width, height, timeout) {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${STYLES}</style>
<style>
  html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  .k-dialog.k-settings-dialog { position: relative; margin: 24px auto; width: min(860px, calc(${width}px - 48px)); }
  /* Reserve 12px for Windows classic scrollbar gutter (Linux headless overlay scrollbars are 0px). */
  .k-dialog-height.k-set-main { padding-right: 24px; }
</style>
</head>
<body>
  <div class="k-dialog k-settings-dialog">
    <div class="k-settings">
      <div class="k-set-body">
        <nav class="k-set-nav"></nav>
        <main class="k-dialog-height k-set-main">
          <div class="k-set-group">
            <ul class="k-list k-set-list">
              <li id="row-toggle" class="k-list-row k-set-row">
                <div class="k-set-row-main">
                  <span class="k-list-icon"></span>
                  <div class="k-list-text"><div class="k-list-title">Start at sign-in</div></div>
                  <div class="k-list-end">
                    <button type="button" class="k-switch"></button>
                  </div>
                </div>
              </li>
              <li id="row-lang" class="k-list-row k-set-row">
                <div class="k-set-row-main">
                  <span class="k-list-icon"></span>
                  <div class="k-list-text"><div class="k-list-title">Language</div></div>
                  <div class="k-list-end">
                    <button type="button" class="k-select">
                      <span class="k-select-value">Follow system</span>
                      <svg class="lucide" width="16" height="16"></svg>
                    </button>
                  </div>
                </div>
              </li>
              <li id="row-scale" class="k-list-row k-set-row">
                <div class="k-set-row-main">
                  <span class="k-list-icon"></span>
                  <div class="k-list-text"><div class="k-list-title">Interface scale</div></div>
                  <div class="k-list-end">
                    <button type="button" class="k-select">
                      <span class="k-select-value">200%</span>
                      <svg class="lucide" width="16" height="16"></svg>
                    </button>
                  </div>
                </div>
              </li>
              <li id="row-hw" class="k-list-row k-set-row">
                <div class="k-set-row-main">
                  <span class="k-list-icon"></span>
                  <div class="k-list-text"><div class="k-list-title">Hardware acceleration</div></div>
                  <div class="k-list-end">
                    <span class="k-list-meta">CPU, about 4.7 GB of memory, 1.8 GB to download</span>
                    <button type="button" class="k-select">
                      <span class="k-select-value">CPU, about 4.7 GB of memory, 1.8 GB to download</span>
                      <svg class="lucide" width="16" height="16"></svg>
                    </button>
                  </div>
                </div>
              </li>
              <li id="row-sub" class="k-list-row k-set-row">
                <div class="k-set-row-main">
                  <span class="k-list-icon"></span>
                  <div class="k-list-text"><div class="k-list-title">New subscriptions go to</div></div>
                  <div class="k-list-end">
                    <button type="button" class="k-select">
                      <span class="k-select-value">Same as similar subscriptions</span>
                      <svg class="lucide" width="16" height="16"></svg>
                    </button>
                  </div>
                </div>
              </li>
            </ul>
          </div>
        </main>
      </div>
    </div>
  </div>
  <pre id="out"></pre>
  <script>
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const result = {};
    for (const id of ["row-toggle", "row-lang", "row-scale", "row-hw", "row-sub"]) {
      const row = document.getElementById(id);
      const val = row.querySelector(".k-select-value");
      let lineTops = new Set();
      if (val) {
        const range = document.createRange();
        range.selectNodeContents(val);
        lineTops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
      }
      const titleEl = row.querySelector(".k-list-title");
      const titleRange = document.createRange();
      titleRange.selectNodeContents(titleEl);
      const titleRects = [...titleRange.getClientRects()];
      const titleLineTops = new Set(titleRects.map((r) => Math.round(r.top)));
      const listRight = row.closest(".k-set-list").getBoundingClientRect().right;
      const meta = row.querySelector(".k-list-meta");
      const selectEl = row.querySelector(".k-select");
      result[id] = {
        select: selectEl ? rect(selectEl) : null,
        value: val ? rect(val) : null,
        title: rect(titleEl),
        titleLines: titleLineTops.size,
        titleOverflowPx: Math.max(...titleRects.map((r) => r.right)) - listRight,
        meta: meta ? rect(meta) : null,
        valueLines: lineTops.size,
      };
    }
    document.getElementById("out").textContent = JSON.stringify(result);
  </script>
</body>
</html>`;
  return readProbe(await dumpDom(html, { windowSize: [width, height], timeout }));
}

async function measureAtViewports(viewports) {
  // 一次只启动一个浏览器。沿用每批的运行时限，给 60 秒的用例留下清理时间。
  const deadline = performance.now() + LAUNCH_TIMEOUT;
  const measurements = [];
  for (const [width, height] of viewports) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) throw new Error(`Chromium layout timed out before measuring ${width} × ${height}`);
    measurements.push(await measureAtViewport(width, height, remaining));
  }
  return measurements;
}

describe.runIf(browserAvailable())("settings select rendered layout in Chromium", () => {
  it("keeps every select trigger at 32px single-line height at 1280px/200%, 1024px/200%, and 872px/200%", {
    timeout: 60000,
  }, async () => {
    // 1280×800 @ 200% -> 640×400 CSS px; 1024×800 @ 200% -> 512×400; 872×800 @ 200% -> 436×400.
    const [w1280, w1024, w872] = await measureAtViewports([
      [640, 400],
      [512, 400],
      [436, 400],
    ]);
    for (const key of ["row-lang", "row-scale", "row-hw", "row-sub"]) {
      expect(w1280[key].select.height, `1280/200 ${key} height`).toBe(32);
      expect(w1280[key].valueLines, `1280/200 ${key} lines`).toBe(1);
    }
    // Stacked rows without status align with the row title on 1280/200.
    expect(Math.abs(w1280["row-lang"].select.left - w1280["row-lang"].title.left)).toBeLessThanOrEqual(1);
    // Hardware acceleration keeps status beside the select on the same line (not on a separate line above it).
    expect(w1280["row-hw"].meta).not.toBeNull();
    expect(w1280["row-hw"].meta.right).toBeLessThanOrEqual(w1280["row-hw"].select.left);
    expect(w1280["row-hw"].meta.top).toBeLessThan(w1280["row-hw"].select.bottom);
    expect(w1280["row-hw"].select.top).toBeLessThan(w1280["row-hw"].meta.bottom);

    // 1024×800 @ 200% (Subscriptions default value & <= 220px status-above-select fallback)
    expect(w1024["row-sub"].select.height).toBe(32);
    expect(w1024["row-sub"].valueLines).toBe(1);
    expect(w1024["row-hw"].select.height).toBe(32);
    expect(w1024["row-hw"].valueLines).toBe(1);
    expect(w1024["row-hw"].meta).not.toBeNull();
    expect(w1024["row-hw"].meta.bottom).toBeLessThanOrEqual(w1024["row-hw"].select.top);

    // 872×800 @ 200% (124px .k-set-row: sibling rows share one left edge, titles stay unclipped & unbroken, status above select)
    for (const id of ["row-lang", "row-scale", "row-hw", "row-sub"]) {
      expect(w872[id].titleOverflowPx, `872/200 ${id} title must not clip at card edge`).toBeLessThanOrEqual(0);
      expect(w872[id].title.left, `872/200 ${id} label left edge must align with sibling non-select row`).toBe(
        w872["row-toggle"].title.left,
      );
      expect(w1280[id].title.left, `1280/200 ${id} label left edge must align with sibling non-select row`).toBe(
        w1280["row-toggle"].title.left,
      );
      expect(w1024[id].title.left, `1024/200 ${id} label left edge must align with sibling non-select row`).toBe(
        w1024["row-toggle"].title.left,
      );
    }
    expect(w872["row-lang"].select.height).toBe(32);
    expect(w872["row-lang"].valueLines).toBe(1);
    expect(w872["row-lang"].value.width).toBeGreaterThanOrEqual(40);
    expect(w872["row-lang"].titleLines, '872/200 "Language" must not break mid-word').toBe(1);
    expect(w872["row-hw"].select.height).toBe(32);
    expect(w872["row-hw"].valueLines).toBe(1);
    expect(w872["row-hw"].value.width).toBeGreaterThanOrEqual(40);
    expect(
      w872["row-hw"].titleLines,
      '872/200 "Hardware acceleration" must wrap only at word boundary',
    ).toBeLessThanOrEqual(2);
    expect(w872["row-hw"].meta).not.toBeNull();
    expect(w872["row-hw"].meta.bottom).toBeLessThanOrEqual(w872["row-hw"].select.top);
  });

  it("keeps horizontal single-row layout at 1280px/100% and 1280px/150%", { timeout: 60000 }, async () => {
    const viewports = [
      [1280, 800],
      [853, 533],
    ];
    for (const m of await measureAtViewports(viewports)) {
      expect(m["row-lang"].select.height).toBe(32);
      expect(m["row-lang"].valueLines).toBe(1);
      // Title and select share the same horizontal row.
      expect(m["row-lang"].title.right).toBeLessThanOrEqual(m["row-lang"].select.left);
      expect(m["row-lang"].title.top).toBeLessThan(m["row-lang"].select.bottom);
      expect(m["row-lang"].select.top).toBeLessThan(m["row-lang"].title.bottom);
    }
  });
});
