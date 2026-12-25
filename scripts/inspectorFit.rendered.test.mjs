import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { appStyles, browserAvailable, LAUNCH_TIMEOUT } from "./layoutHarness.mjs";

// 选中一张图时，详情面板的内容放得下就不能滚；放不下时照常滚得到底。收放标签与间距要真排版，jsdom 里量不出来，
// 所以把真实的面板打包进浏览器，在同一个页面里反复改面板高度。要真的出帧（ResizeObserver 靠它），所以走 CDP；
// 在单独的 node 进程里跑：vitest 的 jsdom 环境换掉了全局的 WebSocket。
const HARNESS = pathToFileURL(join(import.meta.dirname, "layoutHarness.mjs")).href;
const CDP_RUNNER = `
import { withCdp } from ${JSON.stringify(HARNESS)};
const result = await withCdp(async (send) => {
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.enable");
  await send("Page.navigate", { url: process.env.FIT_PAGE });
  for (let i = 0; i < 200; i++) {
    const { result } = await send("Runtime.evaluate", { returnByValue: true, expression: 'document.getElementById("geometry")?.textContent' });
    if (result.value) return result.value;
    await new Promise((done) => setTimeout(done, 100));
  }
  const { result: state } = await send("Runtime.evaluate", { returnByValue: true, expression: "[document.readyState, document.fonts.status, document.querySelectorAll('.insp-fold').length].join()" });
  throw new Error("The details panel never reported its geometry: " + state.value);
});
process.stdout.write(result);
`;

/** 在页面里跑：先量出宽松、收紧两种间距各要多高，再把面板调到这两个高度附近，看还能不能滚。 */
async function probe() {
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  const settle = async () => {
    for (let i = 0; i < 4; i++) await frame();
  };
  const measureHost = async (host) => {
    for (let i = 0; i < 200 && !host.querySelector(".insp-fold .tag-row, .insp-fold [data-tier]"); i++) await frame();
    const body = host.querySelector(".insp-body");
    const panel = host.querySelector(".selection");
    const chrome = () => host.clientHeight - body.clientHeight;
    const at = async (client) => {
      host.style.height = `${client + chrome()}px`;
      await settle();
      body.scrollTop = 1e6;
      const scrolled = body.scrollTop;
      const last = host.querySelector(".insp-file-info").getBoundingClientRect();
      const box = body.getBoundingClientRect();
      const reached = last.bottom <= box.bottom + 0.5;
      body.scrollTop = 0;
      return {
        scrolled,
        reached,
        bar: host.querySelector(".insp-scroll").hasAttribute("data-overflow"),
        gap: Number.parseFloat(getComputedStyle(panel).rowGap),
        fold: host.querySelector(".insp-fold").dataset.fold,
        // 内容撑到纸底：最后一行贴着面板的下内边距。
        rest: box.bottom - Number.parseFloat(getComputedStyle(body).paddingBottom) - last.bottom,
      };
    };
    /** 内容自己要多高（含上下内边距），不算撑到纸底的部分。 */
    const natural = () => {
      panel.style.flex = "none";
      const { paddingTop, paddingBottom } = getComputedStyle(body);
      const height = panel.offsetHeight + Number.parseFloat(paddingTop) + Number.parseFloat(paddingBottom);
      panel.style.flex = "";
      return Math.ceil(height);
    };
    const tall = await at(1300);
    const roomy = natural();
    const short = await at(200);
    const tight = natural();
    const sweep = {};
    for (const [name, height] of [
      ["roomy", roomy + 40],
      ["roomyEdge", roomy - 1],
      ["between", roomy - 20],
      ["tightEdge", tight + 1],
      ["fraction", tight + 1.4],
      ["over", tight - 30],
      ["back", roomy + 40],
    ])
      sweep[name] = await at(height);
    const info = host.querySelector(".insp-file-info");
    // 展开“文件与详情”后再矮 20 px：收紧间距就放得下，标签不动。
    await at(1300);
    info.open = true;
    await settle();
    const opened = natural();
    const openedFits = await at(opened - 20);
    info.open = false;
    await settle();
    const reclosed = await at(roomy + 40);
    return [host.dataset.content, { need: { roomy, tight }, tall, short, ...sweep, openedFits, reclosed }];
  };
  return Object.fromEntries(await Promise.all([...document.querySelectorAll("[data-content]")].map(measureHost)));
}

async function render() {
  const bundle = await build({
    root: resolve(import.meta.dirname, ".."),
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      lib: { entry: resolve(import.meta.dirname, "inspectorFit.fixture.tsx"), name: "fixture", formats: ["iife"] },
    },
  });
  const script = bundle[0].output.find((chunk) => chunk.type === "chunk").code.replaceAll("</script", "<\\/script");
  const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css"><pre id="geometry"></pre>
    <div id="fixture"></div><script>${script}</script>
    <script>
      document.fonts.ready.then(${probe}).then(
        (result) => { document.getElementById("geometry").textContent = JSON.stringify(result); },
        (error) => { document.getElementById("geometry").textContent = JSON.stringify({ error: String(error?.stack ?? error) }); },
      );
    </script>`;
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-fit-"));
  try {
    // 窗口高 1000：以前按窗口高度换间距，这个高度下总是宽松的那一档。
    writeFileSync(join(dir, "app.css"), appStyles(undefined, { inlineFonts: true }));
    writeFileSync(join(dir, "page.html"), page);
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", CDP_RUNNER], {
      env: { ...process.env, FIT_PAGE: pathToFileURL(join(dir, "page.html")).href },
      encoding: "utf8",
      timeout: LAUNCH_TIMEOUT + 10_000,
    });
    const result = JSON.parse(stdout);
    if (result.error) throw new Error(result.error);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.runIf(browserAvailable())("single image details fit their panel", () => {
  let results;
  beforeAll(async () => {
    results = await render();
  }, LAUNCH_TIMEOUT + 30_000);

  const still = { scrolled: 0, bar: false, reached: true };

  it.each(["high", "mixed", "note"])("never scrolls while the content fits: %s", (name) => {
    const { need, ...at } = results[name];
    expect(need.tight, "tighter spacing needs less height").toBeLessThan(need.roomy - 20);
    for (const height of ["tall", "roomy", "roomyEdge", "between", "tightEdge", "fraction", "back"])
      expect({ height, ...at[height] }).toMatchObject({ height, ...still });
  });

  it.each(["high", "mixed", "note"])("fills the panel, with roomy spacing when it fits: %s", (name) => {
    const at = results[name];
    for (const height of ["tall", "roomy", "roomyEdge", "between", "tightEdge", "back", "reclosed"])
      expect(Math.abs(at[height].rest), `${height}: the last row rests on the panel's end`).toBeLessThan(1);
    expect([at.tall.gap, at.roomy.gap, at.back.gap, at.reclosed.gap]).toEqual([24, 24, 24, 24]);
    // 先收间距，再收标签。
    expect(at.between).toMatchObject({ gap: 16, fold: "0" });
  });

  it.each(["high", "mixed", "note"])("still scrolls to the last row when the content cannot fit: %s", (name) => {
    for (const height of ["short", "over"]) {
      expect(results[name][height].scrolled, height).toBeGreaterThan(20);
      expect(results[name][height]).toMatchObject({ bar: true, reached: true });
    }
  });

  it.each(["high", "mixed", "note"])("does not scroll with the file details open while they fit: %s", (name) => {
    expect(results[name].openedFits).toMatchObject(still);
    expect(results[name].reclosed).toMatchObject(still);
  });
});
