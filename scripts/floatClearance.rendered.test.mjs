import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "vite";
import { appStyles, browserAvailable, LAUNCH_TIMEOUT } from "./layoutHarness.mjs";

// 底部浮动件不盖住墙尾、查看器 Dock 两端的提示不被裁。要真滚轮（平滑滚轮按自己的上限停），走 CDP。
// 在单独的 node 进程里跑：vitest 的 jsdom 环境换掉了全局的 WebSocket。
// 设环境变量 FLOAT_SHOTS=<目录> 时把每个场景的截图存到那里。
const HARNESS = pathToFileURL(join(import.meta.dirname, "layoutHarness.mjs")).href;

const CDP_RUNNER = `
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withCdp } from ${JSON.stringify(HARNESS)};

const { page, cases } = JSON.parse(readFileSync(0, "utf8"));
const shots = process.env.FLOAT_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const results = await withCdp(async (send) => {
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { returnByValue: true, expression });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...extra });
  const shot = async (name) => {
    if (!shots) return;
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shots, name + ".png"), Buffer.from(data, "base64"));
  };
  const out = {};
  for (const c of cases) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: c.width, height: c.height, deviceScaleFactor: c.scale ?? 1, mobile: false,
    });
    await send("Page.navigate", { url: page + "?" + c.query });
    for (let i = 0; i < 100; i++) {
      await sleep(50);
      if (await evaluate('!!document.querySelector("#fixture > *")').catch(() => false)) break;
    }
    if (c.windowControls) {
      out[c.name] = await evaluate(\`(() => {
        const band = document.querySelector("[data-tauri-drag-region]");
        const b = band.getBoundingClientRect();
        const buttons = [...document.querySelectorAll(".k-win-btn")];
        return {
          drag: band.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)),
          hits: buttons.map((button) => {
            const r = button.getBoundingClientRect();
            const points = [0.15, 0.5, 0.85];
            return points.every(x => points.every(y =>
              button.contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y))
            ));
          }),
        };
      })()\`);
      continue;
    }
    await sleep(500);
    if (c.viewer) {
      const tips = [];
      const ends = '[...document.querySelectorAll(".viewer-tools .k-dock-item")]';
      for (const end of ["first", "last"]) {
        for (const via of ["pointer", "keyboard"]) {
          await mouse("mouseMoved", 1, 1);
          await evaluate("document.activeElement.blur()");
          await sleep(250);
          const at = end === "first" ? "0" : "-1";
          if (via === "keyboard") await evaluate(ends + ".at(" + at + ").focus()");
          else {
            const p = await evaluate("(() => { const r = " + ends + ".at(" + at + ").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
            await mouse("mouseMoved", p.x, p.y);
          }
          await sleep(700);
          tips.push({ end, via, ...(await evaluate(\`(() => {
            const tip = document.querySelector(".k-dock-tip").getBoundingClientRect();
            const clip = document.querySelector("#fixture").getBoundingClientRect();
            const b = \${ends}.at(\${at}).getBoundingClientRect();
            return { left: tip.left - clip.left, right: clip.right - tip.right, width: tip.width, height: tip.height,
              offCentre: tip.left + tip.width / 2 - (b.left + b.width / 2), hit: b.width };
          })()\`)) });
          await shot(c.name + "-" + end + "-" + via);
        }
      }
      out[c.name] = { tips };
      continue;
    }
    const measure = () => evaluate(\`(() => {
      const el = document.querySelector("[data-wall-scroller]");
      const cards = [...el.querySelectorAll(".card")].map((n) => n.getBoundingClientRect());
      const floats = [...document.querySelectorAll(".k-density-island, .selbar-float .k-dock")]
        .map((n) => n.getBoundingClientRect()).filter((r) => r.width);
      const first = el.querySelector('[data-id="ref-0"]');
      return {
        room: el.scrollHeight - el.clientHeight, left: el.scrollHeight - el.clientHeight - el.scrollTop,
        lastBottom: Math.max(-1, ...cards.map((r) => r.bottom)),
        floatTop: Math.min(...floats.map((r) => r.top)),
        first: first && [first.offsetLeft, first.offsetTop, first.offsetWidth],
        canvas: el.querySelector("[role=listbox]")?.offsetHeight ?? null,
        bar: !!document.querySelector(".selbar-float"),
        lastId: Math.max(-1, ...[...el.querySelectorAll(".card")].map((n) => Number(n.dataset.id.slice(4)))),
        selected: [...el.querySelectorAll('[aria-selected="true"]')].map((n) => n.dataset.id),
      };
    })()\`);
    const middle = await evaluate('(() => { const r = document.querySelector("[data-wall-scroller]").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()');
    const wheelToEnd = async () => {
      for (let i = 0; i < 60; i++) {
        await mouse("mouseWheel", middle.x, middle.y, { deltaX: 0, deltaY: 100 });
        await sleep(20);
      }
      await sleep(1500);
    };
    const start = await measure();
    await shot(c.name + "-start");
    await wheelToEnd();
    const end = await measure();
    await shot(c.name + "-end");
    let zoomed = null;
    if (c.zoom) {
      await mouse("mouseWheel", middle.x, middle.y, { deltaX: 0, deltaY: c.zoom, modifiers: 2 });
      await sleep(900);
      zoomed = { kept: await measure() };
      await wheelToEnd();
      zoomed.end = await measure();
      await shot(c.name + "-zoomed-end");
    }
    let multi = null;
    if (c.multi) {
      await evaluate('document.querySelector("[data-wall-scroller]").scrollTop = 0');
      await sleep(500);
      const points = await evaluate('[...document.querySelectorAll("[data-wall-scroller] .card")].map((n) => n.getBoundingClientRect()).filter((r) => r.top > 0 && r.top + 20 < innerHeight - 120).slice(0, 2).map((r) => ({ x: r.x + 10, y: Math.max(r.y + 10, 10) }))');
      for (const p of points) {
        await mouse("mousePressed", p.x, p.y, { button: "left", clickCount: 1, modifiers: 2 });
        await mouse("mouseReleased", p.x, p.y, { button: "left", clickCount: 1, modifiers: 2 });
        await sleep(150);
      }
      await sleep(800);
      await wheelToEnd();
      multi = await measure();
      await shot(c.name + "-multi-end");
      await evaluate('document.querySelector(".selbar-float [data-dock-id=put] button").click()');
      await sleep(300);
      for (const type of ["rawKeyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", { type, key: "End", code: "End", windowsVirtualKeyCode: 35 });
      await sleep(200);
      multi.picker = await evaluate(\`(() => {
        const picker = document.querySelector(".selection-folder-picker");
        if (!picker) return null;
        const list = picker.querySelector("[role=listbox]");
        const last = list.querySelector("[role=option]:last-child");
        const box = picker.getBoundingClientRect(), r = last.getBoundingClientRect();
        return {
          inside: box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          active: document.activeElement.getAttribute("aria-activedescendant") === last.id,
          reachable: last.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
          scrolled: list.scrollTop > 0,
        };
      })()\`);
      multi.afterPicker = (await measure()).left;
      await shot(c.name + "-folders-end");
    }
    out[c.name] = { start, end, zoomed, multi };
  }
  return out;
}, { timeout: 120000 });
process.stdout.write(JSON.stringify(results));
`;

const WALL = [
  // 最小窗口 640×480 里主区和墙的大小。
  { name: "library-min", query: "view=library&count=9", width: 292, height: 360, zoom: 100, multi: true },
  { name: "library-min-200", query: "view=library&count=9", width: 292, height: 360, scale: 2 },
  { name: "library-wide", query: "view=library&count=24", width: 900, height: 700, zoom: -100, multi: true },
  { name: "library-paged", query: "view=library&count=9&pages=1", width: 292, height: 360 },
  { name: "library-few", query: "view=library&count=1", width: 900, height: 700 },
  { name: "library-empty", query: "view=library&count=0", width: 292, height: 360 },
  { name: "pixiv-narrow", query: "view=pixiv&count=9", width: 500, height: 420 },
  { name: "pixiv-wide", query: "view=pixiv&count=24", width: 900, height: 700 },
];
const WINDOW_CONTROLS = [
  { name: "signed-out", query: "view=signed-out", width: 584, height: 480, windowControls: true },
  { name: "waiting", query: "view=signed-out&waiting", width: 1224, height: 800, windowControls: true },
];
const VIEWER = [
  { name: "viewer-zh", query: "view=viewer&lang=zh-CN", width: 292, height: 360, viewer: true },
  { name: "viewer-en", query: "view=viewer&lang=en", width: 292, height: 360, viewer: true },
  { name: "viewer-wide", query: "view=viewer&lang=zh-CN", width: 900, height: 600, viewer: true },
];

async function render() {
  const bundle = await build({
    root: resolve(import.meta.dirname, ".."),
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      lib: { entry: resolve(import.meta.dirname, "floatClearance.fixture.tsx"), name: "fixture", formats: ["iife"] },
    },
  });
  const script = bundle[0].output.find((chunk) => chunk.type === "chunk").code.replaceAll("</script", "<\\/script");
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-float-"));
  try {
    const page = join(dir, "page.html");
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><style>${appStyles()}
        html, body { margin: 0; height: 100%; overflow: hidden; }
        #fixture { position: fixed; inset: 0; overflow: hidden; container: main / inline-size; }</style>
        <body><div id="fixture" class="app-main main"></div><script>${script}</script>`,
    );
    return JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", CDP_RUNNER], {
        input: JSON.stringify({ page: pathToFileURL(page).href, cases: [...WALL, ...VIEWER, ...WINDOW_CONTROLS] }),
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: 150000,
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.runIf(browserAvailable())("floating controls in the main window", () => {
  let results;
  beforeAll(async () => {
    results = await render();
    if (process.env.FLOAT_SHOTS)
      writeFileSync(join(process.env.FLOAT_SHOTS, "measurements.json"), JSON.stringify(results, null, 1));
  }, LAUNCH_TIMEOUT + 160_000);
  afterAll(() => {
    results = undefined;
  });

  it.each(WINDOW_CONTROLS)("keeps all three window buttons above the drag region: $name", ({ name }) => {
    expect(results[name]).toEqual({ drag: true, hits: [true, true, true] });
  });

  const clear = (m) => {
    expect(m.left, "scrolled to the end").toBeLessThanOrEqual(1);
    expect(m.lastBottom, "last card above the floats").toBeLessThanOrEqual(m.floatTop + 0.5);
  };

  it.each(WALL.filter((c) => !["library-empty", "library-few"].includes(c.name)))(
    "shows the whole last card after wheeling to the end: $name",
    ({ name }) => {
      const { start, end } = results[name];
      clear(end);
      expect(end.canvas, "canvas height, unless a page was appended").toBeGreaterThanOrEqual(start.canvas);
      if (name !== "library-paged") expect(end.canvas).toBe(start.canvas);
      expect(start.first?.slice(0, 2), "first card stays on the canvas pad").toEqual([12, 12]);
    },
  );
  it("appends the next page and keeps the selection", () => {
    const { start, end } = results["library-paged"];
    expect(end.lastId).toBe(14);
    expect(start.canvas).toBeLessThan(end.canvas);
  });
  it.each(["library-min", "library-wide", "pixiv-narrow", "pixiv-wide"])("keeps the selection: %s", (name) => {
    const { count } = { count: name.endsWith("wide") ? 24 : 9 };
    expect(results[name].end.selected).toEqual([`ref-${count - 1}`]);
  });
  it.each(["library-min", "library-wide"])("still clears the floats after Ctrl+wheel zoom: %s", (name) => {
    const { zoomed } = results[name];
    expect(zoomed.kept.selected.length).toBeGreaterThan(0);
    clear(zoomed.end);
  });
  it.each(["library-min", "library-wide"])("clears the taller selection bar: %s", (name) => {
    const { multi } = results[name];
    expect(multi.bar, "selection bar is up").toBe(true);
    clear(multi);
  });
  it("adds no scrolling to a wall that fits or is empty", () => {
    expect(results["library-few"].end.room).toBe(0);
    expect(results["library-empty"].end.room).toBe(0);
  });
  it.each(["library-min", "library-wide"])("End scrolls the folder list without moving the wall: %s", (name) => {
    const { multi } = results[name];
    expect(multi.picker).toEqual({ inside: true, active: true, reachable: true, scrolled: true });
    expect(multi.afterPicker).toBe(multi.left);
  });
  it.each(VIEWER)("keeps both end labels inside the pane: $name", ({ name }) => {
    for (const tip of results[name].tips) {
      expect(tip.left, `${tip.end} ${tip.via} left`).toBeGreaterThanOrEqual(0);
      expect(tip.right, `${tip.end} ${tip.via} right`).toBeGreaterThanOrEqual(0);
      expect(tip.hit).toBe(32);
      if (name === "viewer-wide") expect(Math.abs(tip.offCentre)).toBeLessThan(1);
    }
  });
});
