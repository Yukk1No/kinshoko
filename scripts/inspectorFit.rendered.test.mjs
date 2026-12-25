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
const results = await withCdp(async (send) => {
  await send("Page.enable");
  const out = {};
  for (const scale of JSON.parse(process.env.FIT_SCALES)) {
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: scale, mobile: false });
    await send("Page.navigate", { url: process.env.FIT_PAGE + "?scale=" + scale });
    const read = async (expression) => (await send("Runtime.evaluate", { returnByValue: true, expression })).result.value;
    const ready = 'location.search === "?scale=' + scale + '" && document.getElementById("geometry")?.textContent';
    for (let i = 0; i < 120 && !out[scale]; i++) {
      await new Promise((done) => setTimeout(done, 100));
      out[scale] = await read(ready);
    }
    if (!out[scale])
      throw new Error("The details panel never reported its geometry: " + (await read(
        "[location.search, document.readyState, document.fonts.status, document.querySelectorAll('.insp-fold').length].join()",
      )));
    out[scale] = JSON.parse(out[scale]);
  }
  return out;
});
process.stdout.write(JSON.stringify(results));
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
  const hosts = [...document.querySelectorAll('[data-content]:not([data-content="plain"])')];
  return Object.fromEntries(await Promise.all(hosts.map(measureHost)));
}

/** 内容比面板多出零点几到几像素（CSS 像素）。不到 2 px 由底部留白让出来。 */
const OVER = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.9, 2.25, 3, 12];

/** 在页面里跑：把面板调到比内容矮 `over` px，滚到底，看滚了多少、有没有滚动条、内容下面还留多少。 */
async function probeEdges(overs) {
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  const settle = async () => {
    for (let i = 0; i < 5; i++) await frame();
  };
  const measureHost = async (host) => {
    const body = host.querySelector(".insp-body");
    const plain = host.dataset.content === "plain";
    for (let i = 0; i < 200 && !plain && !host.querySelector(".insp-fold [data-tier]"); i++) await frame();
    const tall = (node) => node.getBoundingClientRect().height;
    const chrome = tall(host) - tall(body);
    const at = async (height) => {
      host.style.height = `${height + chrome}px`;
      await settle();
      body.scrollTop = 1e6;
      const scrolled = body.scrollTop;
      const end = body.getBoundingClientRect().bottom - body.lastElementChild.getBoundingClientRect().bottom;
      const bar = host.querySelector(".insp-scroll").hasAttribute("data-overflow");
      body.scrollTop = 0;
      return { scrolled, bar, end };
    };
    // 先压到最矮，单张详情就用收得最多的一档，再量这一档的内容有多高。
    await at(200);
    const last = body.lastElementChild;
    const flex = last.style.flex;
    last.style.flex = "none";
    const { paddingTop, paddingBottom } = getComputedStyle(body);
    const need = tall(last) + Number.parseFloat(paddingTop) + Number.parseFloat(paddingBottom);
    last.style.flex = flex;
    const edges = [];
    for (const over of overs) edges.push({ over, ...(await at(need - over)) });
    return [host.dataset.content, { edges, back: await at(need + 40) }];
  };
  return Object.fromEntries(await Promise.all([...document.querySelectorAll("[data-content]")].map(measureHost)));
}

/** 100%、125%、150% 缩放。 */
const SCALES = [1, 1.25, 1.5];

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
      const probe = ${probe};
      const probeEdges = ${probeEdges};
      const measure = async () => ({
        edges: await probeEdges(${JSON.stringify(OVER)}),
        fit: location.search === "?scale=1" ? await probe() : null,
      });
      document.fonts.ready.then(measure).then(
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
      env: {
        ...process.env,
        FIT_PAGE: pathToFileURL(join(dir, "page.html")).href,
        FIT_SCALES: JSON.stringify(SCALES),
      },
      encoding: "utf8",
      timeout: LAUNCH_TIMEOUT + 10_000,
    });
    const pages = JSON.parse(stdout);
    for (const { error } of Object.values(pages)) if (error) throw new Error(error);
    return pages;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.runIf(browserAvailable())("single image details fit their panel", () => {
  let results;
  let pages;
  beforeAll(async () => {
    pages = await render();
    results = pages[1].fit;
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

  const edgeCases = SCALES.flatMap((scale) => ["high", "mixed", "note", "plain"].map((name) => ({ scale, name })));
  it.each(edgeCases)("never scrolls by a stray pixel without a scroll bar: $name at $scale", ({ scale, name }) => {
    const { edges, back } = pages[scale].edges[name];
    expect(edges.map(({ over }) => over)).toEqual(OVER);
    // 能滚和有滚动条总是一起出现。
    expect(edges.filter(({ scrolled, bar }) => scrolled > 0 !== bar)).toEqual([]);
    expect(edges.filter(({ scrolled }) => scrolled > 0).map(({ over }) => over)).toEqual([2.25, 3, 12]);
    // 最后一行下面始终留着 16 px 以上，没有裁掉；地方够了留白恢复 18 px。
    expect(edges.filter(({ end }) => end < 15.9 || end > 19.1)).toEqual([]);
    expect(back).toMatchObject({ scrolled: 0, bar: false });
    expect(back.end).toBeGreaterThanOrEqual(17.9);
  });
});
