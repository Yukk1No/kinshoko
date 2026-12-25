import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { build } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { appStyles, browserAvailable, LAUNCH_TIMEOUT } from "./layoutHarness.mjs";

// 一摞图集、选中几张、全选和订阅作品，详情面板和主图库单图用同一套标本卡排法、托盘外观与高度规则。
// 要真排版、真出帧（ResizeObserver）和真实一笔色卡（module Worker），所以通过本地临时 HTTP 托管进真浏览器跑 CDP。
const HARNESS = pathToFileURL(join(import.meta.dirname, "layoutHarness.mjs")).href;
/** 主量测宽度（平常与可拖最窄）以及极窄/主题/语言实测矩阵（160 / 200 / 280 / 320，浅/深，中/英）。 */
const WIDTHS = [320, 280];
const MATRIX_PANELS = [
  "single-sameshort",
  "pixiv-one",
  "pixiv-short",
  "pixiv-liked",
  "pixiv-partial",
  "pixiv-collected",
  "pixiv-held",
  "pixiv-busy",
  "pixiv-collecting",
  "pixiv-expired",
  "pixiv-name",
  "pixiv-page",
  "pixiv-many",
];
const MATRIX = [
  { key: "320-light-zh", width: 320, theme: "light", lang: "zh-CN", full: true },
  { key: "280-light-zh", width: 280, theme: "light", lang: "zh-CN", full: true },
  { key: "160-light-zh", width: 160, theme: "light", lang: "zh-CN", full: false },
  { key: "160-dark-en", width: 160, theme: "dark", lang: "en", full: false },
  { key: "200-light-zh", width: 200, theme: "light", lang: "zh-CN", full: false },
  { key: "200-dark-en", width: 200, theme: "dark", lang: "en", full: false },
  { key: "320-dark-en", width: 320, theme: "dark", lang: "en", full: false },
];
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

const CDP_RUNNER = `
import { withCdp } from ${JSON.stringify(HARNESS)};
const items = JSON.parse(process.env.MULTI_PAGES);
const out = {};
await withCdp(async (send) => {
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.enable");
  for (const { key, url } of items) {
    await send("Page.navigate", { url });
    let value;
    for (let i = 0; i < 240; i++) {
      const { result } = await send("Runtime.evaluate", {
        returnByValue: true,
        expression: \`location.href === \${JSON.stringify(url)} ? document.getElementById("geometry")?.textContent : ""\`,
      });
      if (result.value) {
        value = result.value;
        break;
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    if (!value) throw new Error(\`The details panels never reported their geometry for \${key}\`);
    out[key] = JSON.parse(value);
  }
}, { timeout: 180_000 });
process.stdout.write(JSON.stringify(out));
`;

/** 在页面里跑：量出宽松、收紧两种间距各要多高，再验证无空滚、长内容可达、视觉契约与 160-320 热区/裁切。 */
async function probe() {
  const full = new URLSearchParams(location.search).get("full") === "1";
  const frames = async (count) => {
    for (let i = 0; i < count; i++) await new Promise((done) => requestAnimationFrame(done));
  };
  const hosts = [...document.querySelectorAll("[data-panel]")];
  const extra = { single: ".insp-file-info", many: ".insp-dirs" };
  const loaded = (host, name = host.dataset.panel) => {
    if (name.startsWith("pixiv-")) return Boolean(host.querySelector(".selection"));
    if (!host.querySelector('.tag-panel[aria-busy="false"]')) return false;
    if (!host.querySelector(extra[name.split("-")[0]] ?? ".selection")) return false;
    // 主图库单图必须真实加载完成：头部动作按钮和一笔色卡都已到位。
    if (name.startsWith("single-")) {
      return Boolean(
        host.querySelector(".insp-acts button") &&
          host.querySelector(".insp-stroke > button") &&
          (host.querySelector(".insp-stroke > canvas[data-on]") || host.querySelector(".insp-stroke[data-flat]")),
      );
    }
    return true;
  };
  for (let i = 0; i < 360 && !hosts.every((host) => loaded(host)); i++) await frames(1);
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
    const heights = full ? [roomy + 40, roomy + 1, roomy - 1, tight + 1] : [roomy + 40, tight + 1];
    for (const height of new Set(heights)) if (height > tight) fits.push(await at(height));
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
    const actionsEl = panel.querySelector(".pw-insp-actions");
    const comboText = /收藏 \+ 收图|Bookmark \+ add/;
    const comboSelector =
      'button[aria-label*="收藏并收图"], button[aria-label*="收藏 + 收图"], button[aria-label*="Bookmark on pixiv and add"]';
    const hasComboButton = Boolean(
      panel.querySelector(comboSelector) ||
        [...panel.querySelectorAll(".pw-insp-actions button")].some((b) => comboText.test(b.textContent ?? "")),
    );
    const trayHasButton = trayEl ? trayEl.querySelector("button") !== null : false;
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
    // 动作行里所有按钮紧凑就近，禁止两端拉开空白沙漠，单件作品只放纯图标按钮。
    const rowActionBtns = actionsEl
      ? [...actionsEl.querySelectorAll("button")].filter((btn) => btn.checkVisibility())
      : [];
    const actionBtnGaps = [];
    for (let i = 1; i < rowActionBtns.length; i++) {
      const prev = rowActionBtns[i - 1].getBoundingClientRect();
      const curr = rowActionBtns[i].getBoundingClientRect();
      if (Math.abs(prev.top - curr.top) < 12) actionBtnGaps.push(Math.round(curr.left - prev.right));
    }
    // 每一行（极窄时会折行）第一个图标离内容区左沿多远：和标签、托盘对齐。
    const actionRowStarts = [];
    let previous = null;
    for (const node of actionsEl?.children ?? []) {
      const rect = node.getBoundingClientRect();
      if (previous === null || rect.left <= previous) {
        actionRowStarts.push(node.querySelector("svg").getBoundingClientRect().left - start);
      }
      previous = rect.left;
    }
    // 收齐时“图库”与库名在同一条基线上。
    const heldFact = panel.querySelector(".pw-insp-fact-held");
    const heldOffset = heldFact
      ? heldFact.lastElementChild.getBoundingClientRect().top -
        heldFact.closest("dd").previousElementSibling.getBoundingClientRect().top
      : null;
    const allIconBtns = rowActionBtns.length > 0 && rowActionBtns.every((btn) => btn.classList.contains("k-icon-btn"));
    const heartBtn = panel.querySelector(".pw-insp-actions .insp-like");
    const heartStyle = heartBtn
      ? {
          pressed: heartBtn.getAttribute("aria-pressed"),
          color: getComputedStyle(heartBtn).color,
        }
      : null;
    // 正文交互按钮热区与文字裁切检查（覆盖 160 / 200 / 280 / 320 px 浅深中英）。
    const actionButtons = [...panel.querySelectorAll("button.k-btn, button.k-icon-btn, a.k-icon-btn")].filter((btn) =>
      btn.checkVisibility(),
    );
    const tinyButtons = actionButtons
      .filter((btn) => {
        const r = btn.getBoundingClientRect();
        return r.width < 23.5 || r.height < 23.5;
      })
      .map((btn) => {
        const r = btn.getBoundingClientRect();
        return `${btn.className}:${Math.round(r.width)}x${Math.round(r.height)}`;
      });
    const clippedButtons = [...panel.querySelectorAll("button.k-btn")]
      .filter((btn) => {
        if (!btn.checkVisibility()) return false;
        const lbl = btn.querySelector(".k-label") ?? btn;
        return btn.scrollWidth > btn.clientWidth + 1 || lbl.scrollWidth > lbl.clientWidth + 1;
      })
      .map((btn) => btn.textContent?.trim());
    const overlappingButtons = [];
    for (let i = 0; i < actionButtons.length; i++) {
      const a = actionButtons[i].getBoundingClientRect();
      for (let j = i + 1; j < actionButtons.length; j++) {
        const b = actionButtons[j].getBoundingClientRect();
        if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
          const left = actionButtons[i].getAttribute("aria-label");
          const right = actionButtons[j].getAttribute("aria-label");
          overlappingButtons.push(`${left}|${right}`);
        }
      }
    }
    const artistBtn = panel.querySelector(".pw-insp-by > .insp-link");
    return [
      host.dataset.panel,
      {
        need: { roomy, tight },
        tall,
        fits,
        over,
        wideOverflow: body.scrollWidth - body.clientWidth,
        beyond: inside
          // 添加标签的框两边各伸出 8 px，让里面的字与标签对齐；标题行尾 .insp-acts 右移 6 px，让 16 px 图标右沿对齐内容区。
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
        short: edge - (panel.querySelector(".insp-name > :only-child")?.getBoundingClientRect().right ?? edge),
        pagingOffset: panel.querySelector(".pw-insp-paging")
          ? panel.querySelector(".pw-insp-paging").getBoundingClientRect().left - start
          : null,
        trayLook,
        trayHasButton,
        actionBtnCount: rowActionBtns.length,
        actionBtnGaps,
        actionRowStarts,
        heldOffset,
        actionBtnSizes: rowActionBtns.map((btn) => {
          const r = btn.getBoundingClientRect();
          return { width: Math.round(r.width), height: Math.round(r.height) };
        }),
        hasComboButton,
        allIconBtns,
        heartStyle,
        tinyButtons,
        clippedButtons,
        overlappingButtons,
        sizeBeforeTags:
          sizeEl && tagsEl ? sizeEl.getBoundingClientRect().bottom <= tagsEl.getBoundingClientRect().top + 1 : null,
        tagsBeforeActions:
          tagsEl && actionsEl
            ? tagsEl.getBoundingClientRect().bottom <= actionsEl.getBoundingClientRect().top + 1
            : null,
        actionsBeforeTray:
          actionsEl && trayEl
            ? actionsEl.getBoundingClientRect().bottom <= trayEl.getBoundingClientRect().top + 1
            : null,
        artistAlign: artistBtn ? getComputedStyle(artistBtn).textAlign : null,
        hasStroke: Boolean(panel.querySelector(".insp-stroke > button")),
        hasHeaderActs: Boolean(panel.querySelector(".insp-acts button")),
        title: looks(panel.querySelector(".is-title")),
        heading: look(panel.querySelector("h2, .k-title")),
        primary: looks(panel.querySelector(".is-primary-tag:not(.is-title)")),
        chip: looks([...panel.querySelectorAll(".k-token:not(.is-primary-tag)")].at(-1)),
      },
    ];
  };
  const panels = Object.fromEntries(await Promise.all(hosts.map(measureHost)));
  if (!full) return { ...panels, switched: [], changed: [] };

  // 同一块面板接连换选择，高度不变，每一步都和刚打开的同一种面板比。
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

  // 同一件作品收图/收藏状态变化增减事实托盘后，内容变矮或变高，间距要重新量。
  const changing = document.querySelector("[data-changing]");
  const room = panels["pixiv-liked"].need.roomy + 10;
  const changed = [];
  for (const name of ["pixiv-partial", "pixiv-liked", "pixiv-partial", "pixiv-liked"]) {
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
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-multi-"));
  let server;
  try {
    await build({
      root: resolve(import.meta.dirname, ".."),
      configFile: false,
      logLevel: "silent",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      oxc: { jsx: { runtime: "automatic", development: false } },
      build: {
        outDir: dir,
        emptyOutDir: false,
        lib: {
          entry: resolve(import.meta.dirname, "inspectorMulti.fixture.tsx"),
          formats: ["es"],
          fileName: () => "fixture.js",
        },
      },
    });
    const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><pre id="geometry"></pre>
      <div id="fixture"></div><script type="module" src="/fixture.js"></script>
      <script type="module">
        const report = (result) => { document.getElementById("geometry").textContent = JSON.stringify(result); };
        const run = ${probe};
        const wait = () => document.querySelectorAll("[data-panel]").length > 0 ? document.fonts.ready.then(run) : new Promise((d) => setTimeout(d, 50)).then(wait);
        wait().then(report, (error) => report({ error: String(error?.stack ?? error) }));
      </script>`;
    writeFileSync(join(dir, "app.css"), appStyles(undefined, { inlineFonts: true }));
    writeFileSync(join(dir, "page.html"), page);
    server = createServer((req, res) => {
      const urlPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const target = join(dir, urlPath === "/" ? "page.html" : urlPath.slice(1));
      try {
        const data = readFileSync(target);
        res.writeHead(200, { "Content-Type": MIME[extname(target)] ?? "application/octet-stream" });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const onlyQuery = `&only=${MATRIX_PANELS.join(",")}`;
    const pages = MATRIX.map(({ key, width, theme, lang, full }) => {
      const qs = `width=${width}&theme=${theme}&lang=${lang}&full=${full ? 1 : 0}${full ? "" : onlyQuery}`;
      return { key, url: `http://127.0.0.1:${port}/page.html?${qs}` };
    });
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", CDP_RUNNER], {
      env: { ...process.env, MULTI_PAGES: JSON.stringify(pages) },
      encoding: "utf8",
      timeout: LAUNCH_TIMEOUT + 160_000,
      maxBuffer: 32 * 1024 * 1024,
    });
    const results = JSON.parse(stdout);
    for (const [key, value] of Object.entries(results)) {
      if (value.error) throw new Error(`${key}: ${value.error}`);
    }
    return results;
  } finally {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const CONTENTS = ["short", "long", "huge", "plain", "named", "empty"];
/** 订阅作品的情形，见 inspectorPixiv.panels.tsx。 */
const PIXIV = [
  ...["one", "short", "long", "huge", "none", "name"],
  ...["liked", "partial", "collected", "held", "old", "busy", "collecting", "expired", "animation", "unread"],
  ...["page", "page2", "pages", "many"],
].map((name) => `pixiv-${name}`);
const MULTI = [
  ...CONTENTS.map((name) => `set-${name}`),
  ...CONTENTS.map((name) => `many-${name}`),
  "all-short",
  ...PIXIV,
];
const CASES = WIDTHS.flatMap((width) => MULTI.map((name) => [name, width]));
const keyOf = (width) => `${width}-light-zh`;

describe.runIf(browserAvailable())("image set, multi-selection and pixiv details share the single image layout", () => {
  let results;
  beforeAll(async () => {
    results = await render();
  }, LAUNCH_TIMEOUT + 170_000);

  it.each(CASES)("fills the panel and never scrolls while the content fits: %s at %i", (name, width) => {
    const { tall, fits } = results[keyOf(width)][name];
    expect(tall).toMatchObject({ gap: 24, scrolled: 0, bar: false });
    expect(Math.abs(tall.end), "the content reaches the panel's end").toBeLessThan(1);
    expect(fits.length).toBeGreaterThan(1);
    for (const one of fits) expect(one).toMatchObject({ client: one.client, scrolled: 0, bar: false });
  });

  it.each(CASES)("still scrolls to the last row when the content cannot fit: %s at %i", (name, width) => {
    const { over } = results[keyOf(width)][name];
    if (over === null) return;
    expect(over).toMatchObject({ gap: 16, bar: true });
    expect(over.scrolled).toBeGreaterThan(20);
    expect(over.end, "the last row is reachable").toBeGreaterThan(-1);
  });

  it.each(CASES)("stays inside the panel with one scroller: %s at %i", (name, width) => {
    expect(results[keyOf(width)][name]).toMatchObject({ beyond: [], scrollers: [] });
    expect(Math.abs(results[keyOf(width)][name].short), "the name block spans the panel").toBeLessThan(1);
  });

  it.each(WIDTHS)("measures again when the selection changes in place at %i", (width) => {
    const { switched } = results[keyOf(width)];
    for (const { name, now, fresh } of switched) expect({ name, ...now }).toEqual({ name, ...fresh });
    for (const { name, now } of switched.filter((step) => step.name.endsWith("-short")))
      expect({ name, ...now }).toMatchObject({ name, gap: 24, scrolled: 0, bar: false });
    for (const { name, now } of switched.filter((step) => step.name.endsWith("-huge"))) {
      expect({ name, ...now }).toMatchObject({ name, gap: 16, bar: true });
      expect(now.scrolled, name).toBeGreaterThan(20);
    }
  });

  it("draws names, headings and tags consistently by role across library and pixiv", () => {
    const single = results["320-light-zh"]["single-long"];
    const plain = results["320-light-zh"]["single-plain"];
    const many = results["320-light-zh"]["many-short"];
    const all = results["320-light-zh"]["all-short"];
    // 主图库夹具必须真实带卡片动作与加载完成的一笔色卡。
    expect(single.hasStroke && single.hasHeaderActs).toBe(true);
    expect(single.title && single.primary && single.chip).toBeTruthy();
    for (const name of ["set-long", "many-long"]) {
      expect(results["320-light-zh"][name].primary, name).toEqual(single.primary);
      expect(results["320-light-zh"][name].chip, name).toEqual(single.chip);
    }
    expect(results["320-light-zh"]["set-long"].title).toEqual(single.title);
    expect(results["320-light-zh"]["many-long"].title).toBeNull();

    const typeOf = (box) => ({
      fontSize: box.fontSize,
      fontWeight: box.fontWeight,
      lineHeight: box.lineHeight,
      color: box.color,
    });
    // 单对象主标题角色：图库作者 = 图库无作者文件名 = 订阅单件 / 托盘单页作品名（统一 16/24/600）。
    const singleTitle = typeOf(single.title.name);
    expect(typeOf(plain.heading)).toEqual(singleTitle);
    for (const name of ["pixiv-one", "pixiv-short", "pixiv-name", "pixiv-page"]) {
      expect(typeOf(results["320-light-zh"][name].heading), name).toEqual(singleTitle);
    }
    // 多选与批量标题角色：图库多选 = 图库全选 = 订阅多选 = 订阅托盘多页（统一 16/24/600）。
    const batchTitle = typeOf(many.heading);
    expect(batchTitle).toEqual(singleTitle);
    expect(typeOf(all.heading)).toEqual(batchTitle);
    for (const name of ["pixiv-many", "pixiv-pages"]) {
      expect(typeOf(results["320-light-zh"][name].heading), name).toEqual(batchTitle);
    }
    // 只读标签外形同主图库。
    for (const name of ["pixiv-one", "pixiv-long", "pixiv-page"]) {
      expect(results["320-light-zh"][name].chip, name).toEqual(single.chip);
    }
  });

  it("provides two independent compact actions without combo button and separates factual tray", () => {
    const single = results["320-light-zh"]["single-long"];
    // 第 2 页没有尺寸时，页数贴左对齐；有尺寸时仍靠右。
    expect(Math.abs(results["320-light-zh"]["pixiv-page2"].pagingOffset)).toBeLessThan(1);
    expect(results["320-light-zh"]["pixiv-page"].pagingOffset).toBeGreaterThan(80);
    expect(single.trayLook).toBeTruthy();

    // 所有订阅详情状态都不出现“收藏 + 收图”组合按钮。
    for (const name of PIXIV) {
      expect(results["320-light-zh"][name].hasComboButton, `${name} must not have combo button`).toBe(false);
    }

    // 未收未藏、已收藏未收、多选等无事实时：不渲染空事实托盘；独立动作紧凑排布、热区达标。
    for (const name of ["pixiv-one", "pixiv-short", "pixiv-none", "pixiv-liked"]) {
      const one = results["320-light-zh"][name];
      expect(one.trayLook, `${name} should not draw empty tray`).toBeNull();
      expect(one.actionBtnCount, name).toBe(2);
      expect(one.allIconBtns, `${name} uses compact icon buttons like library`).toBe(true);
      for (const gap of one.actionBtnGaps) expect(gap, `${name} action gap`).toBeLessThanOrEqual(16);
      for (const sz of one.actionBtnSizes) {
        expect(sz.width, name).toBeGreaterThanOrEqual(28);
        expect(sz.height, name).toBeGreaterThanOrEqual(28);
      }
    }
    expect(results["320-light-zh"]["pixiv-many"].trayLook).toBeNull();
    expect(results["320-light-zh"]["pixiv-many"].actionBtnCount).toBe(2);

    // 有真实事实时：浅暖沙托盘与主图库一致且只放事实信息、绝不塞按钮；顺序为尺寸 → 标签 → 动作 → 事实托盘。
    for (const name of [
      "pixiv-partial",
      "pixiv-collected",
      "pixiv-held",
      "pixiv-old",
      "pixiv-expired",
      "pixiv-animation",
      "pixiv-unread",
      "pixiv-page",
    ]) {
      const one = results["320-light-zh"][name];
      expect(one.trayLook, name).toEqual(single.trayLook);
      expect(one.trayHasButton, `${name} factual tray must not contain buttons`).toBe(false);
      expect(one.sizeBeforeTags, name).toBe(true);
      expect(one.tagsBeforeActions, name).toBe(true);
      expect(one.actionsBeforeTray, name).toBe(true);
      for (const gap of one.actionBtnGaps) expect(gap, `${name} action gap`).toBeLessThanOrEqual(16);
    }
    expect(results["320-light-zh"]["pixiv-partial"].actionBtnCount).toBe(2);
    expect(results["320-light-zh"]["pixiv-collected"].actionBtnCount).toBe(1);
    expect(results["320-light-zh"]["pixiv-held"].actionBtnCount).toBe(1);

    for (const name of ["pixiv-collected", "pixiv-held"]) {
      expect(Math.abs(results["320-light-zh"][name].heldOffset), `${name} label and place line up`).toBeLessThan(0.75);
    }

    const unlikedHeart = results["320-light-zh"]["pixiv-short"].heartStyle;
    const likedHeart = results["320-light-zh"]["pixiv-liked"].heartStyle;
    expect(likedHeart.pressed).toBe("true");
    expect(likedHeart.color).not.toBe(unlikedHeart.color);
    expect(results["280-light-zh"]["pixiv-name"].artistAlign).toBe("start");
  });

  it.each(MATRIX.map((m) => m.key))(
    "keeps buttons unclipped, touch targets valid, no horizontal overflow across 160-320px light/dark zh/en: %s",
    (key) => {
      const view = results[key];
      for (const name of MATRIX_PANELS) {
        const one = view[name];
        expect(one.wideOverflow, `${key}:${name} wideOverflow`).toBeLessThanOrEqual(1);
        expect(one.tinyButtons, `${key}:${name} tinyButtons`).toEqual([]);
        expect(one.clippedButtons, `${key}:${name} clippedButtons`).toEqual([]);
        expect(one.overlappingButtons, `${key}:${name} overlappingButtons`).toEqual([]);
        if (name.startsWith("pixiv-")) {
          expect(one.trayHasButton, `${key}:${name} trayHasButton`).toBe(false);
          expect(one.hasComboButton, `${key}:${name} hasComboButton`).toBe(false);
          expect(one.actionRowStarts.length, `${key}:${name} actionRowStarts`).toBeGreaterThan(0);
          for (const left of one.actionRowStarts) {
            expect(Math.abs(left), `${key}:${name} action row aligns with tags`).toBeLessThan(1);
          }
        }
        for (const gap of one.actionBtnGaps) expect(gap, `${key}:${name} actionGap`).toBeLessThanOrEqual(16);
        expect(one.tall, `${key}:${name} tall`).toMatchObject({ scrolled: 0, bar: false });
        if (one.over !== null) {
          expect(one.over.bar, `${key}:${name} over.bar`).toBe(true);
          expect(one.over.end, `${key}:${name} over.end`).toBeGreaterThan(-1);
        }
      }
    },
  );

  it.each(WIDTHS)("measures again when a pixiv work changes in place at %i", (width) => {
    const { changed } = results[keyOf(width)];
    for (const { name, now, fresh } of changed) expect({ name, ...now }).toEqual({ name, ...fresh });
    expect(changed.map(({ now }) => now.gap)).toEqual([16, 24, 16, 24]);
  });
});
