import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { appStyles, browserAvailable, LAUNCH_TIMEOUT } from "./layoutHarness.mjs";

// 一摞图集、选中几张、全选和订阅作品，详情面板和单图用同一套标签与高度规则。要真排版、真出帧（ResizeObserver），
// 所以把真实的面板打包进浏览器，走 CDP；在单独的 node 进程里跑，原因见 inspectorFit.rendered.test.mjs。
const HARNESS = pathToFileURL(join(import.meta.dirname, "layoutHarness.mjs")).href;
/** 平常的宽度，和拖得到的最窄。 */
const WIDTHS = [320, 280];
const CDP_RUNNER = `
import { withCdp } from ${JSON.stringify(HARNESS)};
const result = await withCdp(async (send) => {
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.enable");
  await send("Page.navigate", { url: process.env.MULTI_PAGE });
  for (let i = 0; i < 200; i++) {
    const { result } = await send("Runtime.evaluate", { returnByValue: true, expression: 'document.getElementById("geometry")?.textContent' });
    if (result.value) return result.value;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("The details panels never reported their geometry");
});
process.stdout.write(result);
`;

/** 在页面里跑：量出宽松、收紧两种间距各要多高，再把面板调到这两个高度附近，看还能不能滚。 */
async function probe() {
  const frames = async (count) => {
    for (let i = 0; i < count; i++) await new Promise((done) => requestAnimationFrame(done));
  };
  const hosts = [...document.querySelectorAll("[data-panel]")];
  const extra = { single: ".insp-file-info", many: ".insp-dirs" };
  // 订阅作品的内容一次画完，没有标签时也没有标签区。
  const loaded = (host, name = host.dataset.panel) =>
    (name.startsWith("pixiv-") || host.querySelector('.tag-panel[aria-busy="false"]')) &&
    host.querySelector(extra[name.split("-")[0]] ?? ".selection");
  for (let i = 0; i < 300 && !hosts.every((host) => loaded(host)); i++) await frames(1);
  const missing = hosts.filter((host) => !loaded(host)).map((host) => host.dataset.panel);
  if (missing.length > 0) throw new Error(`Panels without content: ${missing}`);

  const look = (node) => {
    if (!node) return null;
    const { fontSize, fontWeight, lineHeight, color, backgroundColor, padding, borderRadius } = getComputedStyle(node);
    return { fontSize, fontWeight, lineHeight, color, backgroundColor, padding, borderRadius };
  };
  const looks = (node) => node && { tag: look(node), name: look(node.querySelector(".tag-name")) };
  const padding = (body, side) => Number.parseFloat(getComputedStyle(body)[`padding${side}`]);
  /** 把面板的内容区调到 `client` 高，再看间距和还能不能滚。 */
  const atHeight = async (host, client) => {
    const body = host.querySelector(".insp-body");
    const panel = host.querySelector(".selection");
    host.style.height = `${client + host.clientHeight - body.clientHeight}px`;
    await frames(4);
    body.scrollTop = 1e6;
    const scrolled = body.scrollTop;
    const end = body.getBoundingClientRect().bottom - padding(body, "Bottom") - panel.getBoundingClientRect().bottom;
    body.scrollTop = 0;
    return {
      client,
      scrolled,
      end,
      bar: host.querySelector(".insp-scroll").hasAttribute("data-overflow"),
      gap: Number.parseFloat(getComputedStyle(panel).rowGap),
    };
  };
  const measureHost = async (host) => {
    const body = host.querySelector(".insp-body");
    const panel = host.querySelector(".selection");
    const pad = (side) => padding(body, side);
    const at = (client) => atHeight(host, client);
    /** 内容自己要多高（含上下内边距），不算撑到纸底的部分。 */
    const natural = () => {
      panel.style.flex = "none";
      const height = panel.offsetHeight + pad("Top") + pad("Bottom");
      panel.style.flex = "";
      return Math.ceil(height);
    };
    const tall = await at(4000);
    const roomy = natural();
    await at(40);
    const tight = natural();
    const fits = [];
    for (const height of new Set([roomy + 40, roomy + 1, roomy - 1, tight + 1, roomy + 40]))
      if (height > tight) fits.push(await at(height));
    const over = tight > 160 ? await at(tight - 40) : null;
    await at(4000);
    const edge = body.getBoundingClientRect().right - pad("Right");
    const start = body.getBoundingClientRect().left + pad("Left");
    const inside = [...panel.querySelectorAll("*")].filter(
      (node) => !node.closest(".sr-only") && node.checkVisibility(),
    );
    const trayEl = panel.querySelector("dl.insp-facts.is-tray");
    const tagsEl = panel.querySelector(".tag-panel");
    const sizeEl = panel.querySelector(".insp-size");
    const bothBtn = panel.querySelector(".pw-insp-task > .k-btn");
    const batchRow = panel.querySelector(".pw-insp-batch");
    const trayButtons = trayEl
      ? [...trayEl.querySelectorAll("button.k-icon-btn")].map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            width: Math.round(r.width),
            height: Math.round(r.height),
            pressed: btn.getAttribute("aria-pressed"),
            color: getComputedStyle(btn).color,
          };
        })
      : [];
    const trayLook = trayEl
      ? (() => {
          const s = getComputedStyle(trayEl);
          return {
            backgroundColor: s.backgroundColor,
            borderRadius: s.borderRadius,
            padding: s.padding,
            lineHeight: s.lineHeight,
            borderTopStyle: s.borderTopStyle,
          };
        })()
      : null;
    const artistBtn = panel.querySelector(".pw-insp-by > .insp-link");
    return [
      host.dataset.panel,
      {
        need: { roomy, tight },
        tall,
        fits,
        over,
        beyond: inside
          // 添加标签的框两边各伸出 8 px，让里面的字与标签对齐；标题行尾的 .insp-acts 右移 6 px，让 16 px 图标右沿对齐内容区。
          .filter((node) => !node.closest(".k-tag-field, .k-icon-btn, .insp-look"))
          .filter((node) => {
            const limit = node.classList.contains("insp-acts") ? edge + 6.5 : edge + 0.5;
            return node.getBoundingClientRect().right > limit;
          })
          .map((node) => `${node.tagName}.${node.getAttribute("class")}`),
        scrollers: inside
          .filter(
            (node) => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight,
          )
          .map((node) => node.className),
        // 名字一栏的右边离内容右边还差多少；有按钮时按钮占着。
        short: edge - (panel.querySelector(".insp-name > :only-child")?.getBoundingClientRect().right ?? edge),
        // 页数标签离内容左沿的距离；没有尺寸时应当贴左对齐，不能靠右漂着。
        pagingOffset: panel.querySelector(".pw-insp-paging")
          ? panel.querySelector(".pw-insp-paging").getBoundingClientRect().left - start
          : null,
        // 标本卡视觉契约：区块顺序、浅暖沙托盘外观与框套框检查、行尾图标尺寸与色阶。
        trayLook,
        trayHasButton: trayEl ? trayEl.querySelector(".k-btn") !== null : false,
        trayButtons,
        tagsBeforeTray:
          tagsEl && trayEl ? tagsEl.getBoundingClientRect().bottom <= trayEl.getBoundingClientRect().top + 1 : null,
        sizeBeforeTags:
          sizeEl && tagsEl ? sizeEl.getBoundingClientRect().bottom <= tagsEl.getBoundingClientRect().top + 1 : null,
        bothBelowTrayGap:
          trayEl && bothBtn
            ? Math.round(bothBtn.getBoundingClientRect().top - trayEl.getBoundingClientRect().bottom)
            : null,
        manyBothAboveBatch:
          bothBtn && batchRow
            ? bothBtn.getBoundingClientRect().bottom <= batchRow.getBoundingClientRect().top + 1
            : null,
        artistAlign: artistBtn ? getComputedStyle(artistBtn).textAlign : null,
        title: looks(panel.querySelector(".is-title")),
        heading: look(panel.querySelector("h2, .k-title")),
        primary: looks(panel.querySelector(".is-primary-tag:not(.is-title)")),
        chip: looks([...panel.querySelectorAll(".k-token:not(.is-primary-tag)")].at(-1)),
      },
    ];
  };
  const panels = Object.fromEntries(await Promise.all(hosts.map(measureHost)));

  // 同一块面板接连换选择，高度不变，每一步都和刚打开的同一种面板比。这个高度刚好让选中几张、标签少的情形
  // 用宽松间距：除了内容，底下还要留 8 px（tagFold.ts 的 BREATH）。
  const client = panels["many-short"].need.roomy + 10;
  const switching = document.querySelector("[data-switching]");
  const tags = (host) => host.querySelectorAll(".k-token").length;
  const rounded = async (host) => {
    const { end, ...rest } = await atHeight(host, client);
    return { ...rest, end: Math.round(end) + 0 };
  };
  const switched = [];
  for (const name of [
    "many-huge",
    "many-short",
    "set-huge",
    "set-short",
    "single-long",
    "many-short",
    "many-huge",
    "single-long",
    "set-short",
  ]) {
    const fresh = document.querySelector(`[data-panel="${name}"]`);
    window.showPanel(name);
    const ready = () =>
      switching.dataset.switching === name && loaded(switching, name) && tags(switching) === tags(fresh);
    for (let i = 0; i < 120 && !ready(); i++) await frames(1);
    if (!ready()) throw new Error(`The panel never switched to ${name}`);
    switched.push({ name, now: await rounded(switching), fresh: await rounded(fresh) });
  }

  // 同一件作品收好、收藏好之后，内容变矮，间距要重新量；这个高度收好了刚好够宽松间距，没收好时要收紧。
  const changing = document.querySelector("[data-changing]");
  const room = panels["pixiv-held"].need.roomy + 10;
  const changed = [];
  for (const name of ["pixiv-busy", "pixiv-held", "pixiv-busy", "pixiv-held"]) {
    window.showWork(name);
    await frames(4);
    const { gap, scrolled, bar } = await atHeight(changing, room);
    const fresh = await atHeight(document.querySelector(`[data-panel="${name}"]`), room);
    changed.push({
      name,
      now: { gap, scrolled, bar },
      fresh: { gap: fresh.gap, scrolled: fresh.scrolled, bar: fresh.bar },
    });
  }
  return { ...panels, switched, changed };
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
      lib: { entry: resolve(import.meta.dirname, "inspectorMulti.fixture.tsx"), name: "fixture", formats: ["iife"] },
    },
  });
  const script = bundle[0].output.find((chunk) => chunk.type === "chunk").code.replaceAll("</script", "<\\/script");
  const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css"><pre id="geometry"></pre>
    <div id="fixture"></div><script>${script}</script>
    <script>
      const report = (result) => { document.getElementById("geometry").textContent = JSON.stringify(result); };
      document.fonts.ready.then(${probe}).then(report, (error) => report({ error: String(error?.stack ?? error) }));
    </script>`;
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-multi-"));
  try {
    writeFileSync(join(dir, "app.css"), appStyles(undefined, { inlineFonts: true }));
    writeFileSync(join(dir, "page.html"), page);
    const measured = await Promise.all(
      WIDTHS.map(async (width) => {
        const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", CDP_RUNNER], {
          env: { ...process.env, MULTI_PAGE: `${pathToFileURL(join(dir, "page.html")).href}?width=${width}` },
          encoding: "utf8",
          timeout: LAUNCH_TIMEOUT + 10_000,
        });
        const result = JSON.parse(stdout);
        if (result.error) throw new Error(result.error);
        return [width, result];
      }),
    );
    return Object.fromEntries(measured);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const CONTENTS = ["short", "long", "huge", "plain", "named", "empty"];
/** 订阅作品的情形，见 inspectorPixiv.panels.tsx。 */
const PIXIV = [
  ...["one", "short", "long", "huge", "none", "name"],
  ...["liked", "partial", "held", "old", "busy", "expired", "animation", "unread"],
  ...["page", "page2", "pages", "many"],
].map((name) => `pixiv-${name}`);
const MULTI = [
  ...CONTENTS.map((name) => `set-${name}`),
  ...CONTENTS.map((name) => `many-${name}`),
  "all-short",
  ...PIXIV,
];
const CASES = WIDTHS.flatMap((width) => MULTI.map((name) => [name, width]));

describe.runIf(browserAvailable())("image set, multi-selection and pixiv details share the single image layout", () => {
  let results;
  beforeAll(async () => {
    results = await render();
  }, LAUNCH_TIMEOUT + 30_000);

  it.each(CASES)("fills the panel and never scrolls while the content fits: %s at %i", (name, width) => {
    const { tall, fits } = results[width][name];
    expect(tall).toMatchObject({ gap: 24, scrolled: 0, bar: false });
    expect(Math.abs(tall.end), "the content reaches the panel's end").toBeLessThan(1);
    expect(fits.length).toBeGreaterThan(1);
    for (const one of fits) expect(one).toMatchObject({ client: one.client, scrolled: 0, bar: false });
  });

  it.each(CASES)("still scrolls to the last row when the content cannot fit: %s at %i", (name, width) => {
    const { over } = results[width][name];
    if (over === null) return;
    expect(over).toMatchObject({ gap: 16, bar: true });
    expect(over.scrolled).toBeGreaterThan(20);
    expect(over.end, "the last row is reachable").toBeGreaterThan(-1);
  });

  it.each(CASES)("stays inside the panel with one scroller: %s at %i", (name, width) => {
    expect(results[width][name]).toMatchObject({ beyond: [], scrollers: [] });
    expect(Math.abs(results[width][name].short), "the name block spans the panel").toBeLessThan(1);
  });

  it.each(WIDTHS)("measures again when the selection changes in place at %i", (width) => {
    const { switched } = results[width];
    for (const { name, now, fresh } of switched) expect({ name, ...now }).toEqual({ name, ...fresh });
    for (const { name, now } of switched.filter((step) => step.name.endsWith("-short")))
      expect({ name, ...now }).toMatchObject({ name, gap: 24, scrolled: 0, bar: false });
    for (const { name, now } of switched.filter((step) => step.name.endsWith("-huge"))) {
      expect({ name, ...now }).toMatchObject({ name, gap: 16, bar: true });
      expect(now.scrolled, name).toBeGreaterThan(20);
    }
  });

  it("draws names and tags like the single image details", () => {
    const single = results[320]["single-long"];
    expect(single.title && single.primary && single.chip).toBeTruthy();
    for (const name of ["set-long", "many-long"]) {
      expect(results[320][name].primary, name).toEqual(single.primary);
      expect(results[320][name].chip, name).toEqual(single.chip);
    }
    expect(results[320]["set-long"].title).toEqual(single.title);
    // 选中几张时标题是“N 张一起整理”，作者不再另起一个标题。
    expect(results[320]["many-long"].title).toBeNull();
  });

  it("draws pixiv works like the single image details", () => {
    const single = results[320]["single-long"];
    for (const name of ["pixiv-one", "pixiv-long", "pixiv-page"])
      expect(results[320][name].chip, name).toEqual(single.chip);
    // 作品名和图库里的作者是同一级标题。
    for (const name of PIXIV) {
      const { fontSize, fontWeight, lineHeight, color } = results[320][name].heading;
      const { name: author } = single.title;
      expect({ name, fontSize, fontWeight, lineHeight }).toEqual({
        name,
        fontSize: author.fontSize,
        fontWeight: author.fontWeight,
        lineHeight: author.lineHeight,
      });
      expect(color, name).toBe(author.color);
    }
    // 第 2 页没有尺寸时，页数贴左对齐；有尺寸时仍靠右。
    expect(Math.abs(results[320]["pixiv-page2"].pagingOffset)).toBeLessThan(1);
    expect(results[320]["pixiv-page"].pagingOffset).toBeGreaterThan(80);
    // 整体标本卡风格与主图库一致：尺寸 → 标签 → 浅暖沙托盘 → 纸面组合按钮（不框套框）。
    expect(single.trayLook).toBeTruthy();
    for (const name of ["pixiv-one", "pixiv-short", "pixiv-partial", "pixiv-held", "pixiv-page"]) {
      const one = results[320][name];
      expect(one.trayLook, name).toEqual(single.trayLook);
      expect(one.trayHasButton, name).toBe(false);
      expect(one.sizeBeforeTags, name).toBe(true);
      expect(one.tagsBeforeTray, name).toBe(true);
      for (const btn of one.trayButtons) {
        expect({ width: btn.width, height: btn.height }, name).toEqual({ width: 24, height: 24 });
        if (btn.pressed !== "true") expect(btn.color, name).not.toBe(single.title.name.color);
      }
    }
    // 组合按钮紧跟在托盘下方纸面上（12 px 关联距），不在托盘里。
    expect(results[320]["pixiv-short"].bothBelowTrayGap).toBeGreaterThanOrEqual(8);
    expect(results[320]["pixiv-short"].bothBelowTrayGap).toBeLessThanOrEqual(16);
    // 已收藏心形用强调色，与未收藏心形区分。
    const unlikedHeart = results[320]["pixiv-short"].trayButtons[0];
    const likedHeart = results[320]["pixiv-liked"].trayButtons[0];
    expect(likedHeart.pressed).toBe("true");
    expect(likedHeart.color).not.toBe(unlikedHeart.color);
    // 长画师名折行左对齐，不居中。
    expect(results[280]["pixiv-name"].artistAlign).toBe("start");
    // 选中多件不套事实托盘，主动作“收藏 + 收图”在次要行“收进图库”上方。
    expect(results[320]["pixiv-many"].trayLook).toBeNull();
    expect(results[320]["pixiv-many"].manyBothAboveBatch).toBe(true);
  });

  it.each(WIDTHS)("measures again when a pixiv work changes in place at %i", (width) => {
    const { changed } = results[width];
    for (const { name, now, fresh } of changed) expect({ name, ...now }).toEqual({ name, ...fresh });
    expect(changed.map(({ now }) => now.gap)).toEqual([16, 24, 16, 24]);
  });
});
