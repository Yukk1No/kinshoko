import { createServer } from "vite";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { study } from "./art.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const dir = fileURLToPath(new URL(".", import.meta.url)),
  root = fileURLToPath(new URL("../../../", import.meta.url));
process.chdir(root);
// Usage: node design/prototype/ux-history/run.mjs <fresh-directory> <audit|edges|before|after|returns-before|returns-after|keys>.
// The stage selects assertions only. Vite always loads the production components on disk.
const label = process.argv[2] ?? "repeat";
const variant = process.argv[3] ?? label;
assert(["before", "after", "audit", "edges", "returns-before", "returns-after", "keys"].includes(variant));
assert.match(label, /^[a-z-]+$/);
const out = dir + label;
mkdirSync(out);
const host = "127.0.0.1",
  port = Number(process.env.HISTORY_PORT || 41793);
assert(Number.isInteger(port) && port >= 1024 && port <= 65535);
const listeners = () => execFileSync("ss", ["-Hltnp", "sport = :" + port], { encoding: "utf8" }).trim();
assert.equal(listeners(), "");
const profile = mkdtempSync(root + "node_modules/ux-profile-");
const events = [],
  note = (...x) => {
    events.push(x);
  };
let server, ctx, p, mainPid, complete = false;
const own = () =>
  readdirSync("/proc")
    .filter((n) => /^\d+$/.test(n))
    .filter((n) => {
      try {
        return readFileSync("/proc/" + n + "/cmdline", "utf8")
          .split("\0")
          .includes("--user-data-dir=" + profile);
      } catch {
        return false;
      }
    });
try {
  server = await createServer({
    configFile: dir + "../main-window-material/vite.config.ts",
    server: { host, port, open: false, strictPort: true, hmr: false, watch: null },
    plugins: [
      {
        name: "study",
        configureServer(s) {
          s.middlewares.use((req, res, next) => {
            const id = /^\/__thumb\/s(\d+)(?:\/|\?|$)/.exec(req.url);
            if (!id) return next();
            res.setHeader("Content-Type", "image/svg+xml");
            res.end(study(+id[1]));
          });
        },
      },
    ],
  });
  await server.listen();
  assert(listeners().includes("pid=" + process.pid + ",") && listeners().includes(host + ":" + port));
  ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    deviceScaleFactor: 2,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    viewport: { width: 1280, height: 800 },
    args: ["--disable-background-networking", "--disable-dev-shm-usage"],
  });
  mainPid = own().find((n) => !readFileSync("/proc/" + n + "/cmdline", "utf8").includes("--type="));
  assert(mainPid);
  p = ctx.pages()[0];
  p.setDefaultTimeout(5200);
  const base = "http://" + host + ":" + port;
  await ctx.route("**/*", (r) => {
    if (
      r
        .request()
        .url()
        .startsWith(base + "/")
    )
      return r.continue();
    note("blocked");
    return r.abort();
  });
  p.on("pageerror", () => note("error"))
    .on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") note(m.type());
    })
    .on("response", (r) => {
      if (r.status() >= 400) note("http");
    });
  await p.clock.install({ time: new Date("2026-12-28T12:00:00+08:00") });
  const q = (s) => p.locator(s),
    pause = (ms) => p.waitForTimeout(ms),
    key = (s) => p.keyboard.press(s),
    tile = (i) => q(".capture-tile[data-id=s" + i + "]"),
    open = (i) => tile(i).locator(".capture-tile-open"),
    rail = q(".rail [data-section=captures]"),
    btn = (name, where = p) => where.getByRole("button", { name, exact: true });
  const report = async () => {
    const data = await p.evaluate(() => ({ missing: [...lab.missing], calls: lab.log }));
    events.push(["ipc", data]);
    assert.deepEqual(data.missing, []);
  };
  const go = async (w = 1280, h = 800, dark = false, state = "normal") => {
    if (p.url().startsWith(base)) await report();
    await p.goto("about:blank");
    await p.setViewportSize({ width: w, height: h });
    await p.mouse.move(w - 100, h - 50);
    await p.goto(
      base +
        "/design/prototype/ux-history/?variant=now&deep&bar=0&inspector=" +
        (state === "compact" ? 1 : 0) +
        "&case=" +
        state +
        "&theme=" +
        (dark ? "dark" : "light"),
      { timeout: 30000 },
    );
    await rail.waitFor({ timeout: 18000 });
    await rail.click();
    await q(".capture-history").waitFor();
    await p.evaluate(() => document.fonts.ready);
    await pause(550);
  };
  const shot = async (name) => {
    await pause(510);
    const data = await p.evaluate(() => {
      const rect = (s) => {
        const e = document.querySelector(s);
        if (e) {
          const { x, y, width, height } = e.getBoundingClientRect();
          return [x, y, width, height];
        }
      };
      return {
        size: [innerWidth, innerHeight, devicePixelRatio],
        theme: document.documentElement.dataset.theme,
        scroll: [scrollX, scrollY],
        pane: rect(".capture-history"),
        dock: rect(".capture-dock .k-dock"),
        focus:
          document.activeElement?.closest(".capture-tile")?.dataset.id ??
          document.activeElement?.getAttribute("aria-label") ??
          document.activeElement?.tagName,
        selected: [...document.querySelectorAll(".capture-tile-open[aria-pressed=true]")].map(
          (e) => e.closest(".capture-tile").dataset.id,
        ),
        missing: [...lab.missing],
      };
    });
    assert.equal(data.pane[0], 56);
    note(name, JSON.stringify(data));
    await p.screenshot({ path: out + "/" + name + ".png", scale: "device" });
  };
  const fail = (name) => p.evaluate((n) => lab.fail(n), name);
  const dock = q(".capture-dock"),
    selected = () =>
      p.evaluate(() =>
        [...document.querySelectorAll(".capture-tile-open[aria-pressed=true]")].map(
          (e) => e.closest(".capture-tile").dataset.id,
        ),
      );
  const calls = (name) => p.evaluate((n) => lab.log.filter((x) => x.name === n), name);
  const last = async (n) => (await calls(n)).at(-1).args;
  const menu = (s) => p.getByRole("menuitem", { name: s, exact: true });
  const clickByPoint = async (el, button = "left") => {
    await el.waitFor();
    await pause(330);
    const { x, y, width, height } = await el.boundingBox();
    await p.mouse.click(x + width / 2, y + height / 2, { button });
    await pause(380);
  };
  const choose = async (name, text) => {
    await clickByPoint(p.getByRole("combobox", { name, exact: true }));
    await clickByPoint(q(".k-picker-name").filter({ hasText: text }));
  };

  const active = () =>
    p.evaluate(() => document.activeElement?.closest(".capture-tile")?.dataset.id ?? document.activeElement.tagName);
  const point = async (i) => {
    await open(i).hover();
    await pause(250);
  };
  const right = async (i) => {
    await open(i).click({ button: "right" });
    await pause(270);
  };
  const undo = btn("撤销");
  const clearMouse = () => p.mouse.move(420, 75);

  if (variant === "before" || variant === "after") {
    for (const [name, width, height, dark, via, state] of [
      ["wide", 1280, 800, false, "dock", "normal"],
      ["small", 640, 480, true, "to", "normal"],
      ["compact", 840, 540, false, "menu", "compact"],
      ["private", 640, 480, false, "dock", "private"],
    ]) {
      await go(width, height, dark, state);
      await open(1).click({ modifiers: ["Control"] });
      await open(3).click({ position: { x: 60, y: 45 } });
      await clearMouse();
      assert.deepEqual(await selected(), ["s1", "s3"]);
      if (name === "wide") await shot("select");
      await fail("partial");
      if (via === "dock") await btn("收藏", dock).click();
      else {
        await clickByPoint(open(1), "right");
        if (via === "menu") await clickByPoint(menu("收藏（2 张）"));
        else {
          await clickByPoint(menu("收藏到…"));
          await choose("图库", "春季");
          await choose("文件夹", "背景");
          if (variant === "before") await shot("destination");
          await clickByPoint(btn("收藏", q(".k-dialog")));
        }
      }
      await clearMouse();
      await pause(1600);
      await shot(name);
      if (name === "wide" || name === "small")
        await p.screenshot({
          path: out + "/" + name + "-detail.png",
          clip: { x: width - 380, y: height - 280, width: 380, height: 280 },
          scale: "device",
        });
      const front = q(".k-toast[data-front]");
      const text = await front.innerText();
      note("front", name, text);
      assert.deepEqual(await selected(), ["s3"]);
      assert.equal((await calls("collect_captures")).length, 1);
      assert.deepEqual((await last("collect_captures")).ids, ["s1", "s3"]);
      assert.deepEqual(
        (await last("collect_captures")).destination,
        via === "to" ? { libraryId: "L2", folderId: "G3" } : null,
      );
      if (state === "private") assert(!text.includes("工作参考") && !text.includes("未归类"));
      else assert(text.includes(via === "to" ? "背景" : "未归类"));
      if (variant === "after") {
        assert.equal(await q(".k-toast").count(), 1);
        assert(text.includes("已收藏 1 张，1 张没存下") && text.includes("无法写入图库"));
        assert.equal(await front.getAttribute("data-tone"), "error");
      } else {
        assert.equal(await q(".k-toast").count(), 2);
        assert(!text.includes("无法写入图库"));
        if (name === "wide") {
          await front.hover();
          await pause(650);
          await shot("expanded");
          await clearMouse();
        }
      }
      await btn("收藏", dock).click();
      await pause(400);
      assert.deepEqual((await last("collect_captures")).ids, ["s3"]);
      assert.deepEqual(await selected(), []);
      const records = await calls("collect_captures");
      assert.equal(records.length, 2);
      assert.notEqual(records[0].args.requestId, records[1].args.requestId);
      assert.deepEqual(records[1].result.destination, records[0].result.destination);
      note("retry-target", records[1].result.destination);
      if (variant === "after") assert.equal(await q(".k-toast[data-tone=error]").count(), 0);
      if (name === "small") await shot("retry");
    }
  }
  if (variant === "audit") {
    await go();
    await shot("01-rest");
    await point(1);
    await pause(360);
    await shot("02-hover");
    await btn("查看大图", tile(1)).click();
    await p.mouse.move(900, 500);
    await shot("03-view");
    await key("Escape");
    await pause(540);
    note("preview-return", await active());
    assert.equal(await active(), "s1");
    await point(1);
    await btn("收藏", tile(1)).click();
    await clearMouse();
    await shot("04-collected");
    assert.deepEqual((await last("collect_captures")).ids, ["s1"]);
    assert.equal((await last("collect_captures")).destination, null);
    await clickByPoint(btn("换位置"));
    await clickByPoint(p.getByRole("combobox", { name: "文件夹", exact: true }));
    await p.getByRole("combobox", { name: "查找文件夹" }).waitFor();
    await p.keyboard.insertText("背景");
    await pause(360);
    await key("Enter");
    await pause(340);
    await shot("05-move");
    await clickByPoint(btn("换到这里"));
    await pause(400);
    assert.deepEqual((await last("move_collected_capture")).destination, { libraryId: "L1", folderId: "F3" });
    await go(640, 480);
    await right(1);
    await shot("06-menu");
    await clickByPoint(menu("收藏到…"));
    await choose("图库", "春季");
    await choose("文件夹", "背景");
    await fail("denied");
    await clickByPoint(btn("收藏", q(".k-dialog")));
    await shot("07-denied");
    await clickByPoint(btn("收藏", q(".k-dialog")));
    await shot("08-long");
    const writes = await calls("collect_captures");
    assert.deepEqual(writes[0].args.destination, { libraryId: "L2", folderId: "G3" });
    assert.deepEqual(writes[1].args, writes[0].args);

    await go(640, 480, true, "loading");
    await shot("09-loading");
    await p.evaluate(() => lab.release());
    await open(1).waitFor();
    await go(640, 480, false, "error");
    await shot("10-readerror");
    await btn("重试", q(".capture-history")).click();
    await open(1).waitFor();
    await go(640, 480, true, "empty");
    await shot("11-empty");
    await go(640, 480, true);
    await open(1).click();
    await clearMouse();
    await shot("12-pin");
    assert.deepEqual(await last("pin_capture"), { id: "s1", mode: "recallOrPin" });
    await key("Space");
    await shot("13-view");
    await key("Space");
    await pause(550);
    note("space-return", await active());
    assert.equal(await active(), "s1");
    assert.equal((await calls("pin_capture")).length, 1);

    await go(640, 480, true);
    await point(1);
    await tile(1).getByRole("checkbox").click();
    await key("Shift+ArrowDown");
    await key("Shift+ArrowDown");
    await clearMouse();
    await shot("14-three");
    assert.deepEqual(await selected(), ["s1", "s2", "s3"]);
    await key("Delete");
    await shot("15-delete");
    await fail("undo_delete_captures");
    await undo.click();
    await shot("16-undo-error");
    await q(".k-toast-action.is-icon").last().click();
    await pause(680);
    await shot("17-restored");
    assert.equal(await q(".capture-tile").count(), 10);
    const changes = await calls("undo_delete_captures");
    assert.equal(changes[0].args.token, changes[1].args.token);
    await key("Space");
    await pause(380);
    note("space-after-undo", await active(), await q(".capture-viewer").count());

    await go(640, 480, true, "delayed");
    await open(1).click({ modifiers: ["Control"] });
    await key("Shift+ArrowDown");
    await key("Delete");
    await undo.click();
    await pause(950);
    await key("Space");
    await pause(440);
    note("space-after-slow-undo", await active(), await q(".capture-viewer").count());
  }
  if (variant === "edges") {
    const pickTwo = async () => {
      await open(1).click({ modifiers: ["Control"] });
      await key("Shift+ArrowDown");
      assert.deepEqual(await selected(), ["s1", "s2"]);
    };
    const item = (rx) => p.getByRole("menuitem", { name: rx });
    const checkPins = async (expected) => {
      await pause(520);
      assert.deepEqual(
        (await calls("pin_capture")).map((e) => [e.args.id, e.args.mode]),
        expected,
      );
    };
    const rec = "recallOrPin";
    await go(640, 480, false);
    await open(1).click({ modifiers: ["Control"] });
    await key("Control+a");
    await clearMouse();
    assert.equal((await selected()).length, 10);
    await key("Escape");
    assert.deepEqual(await selected(), []);
    await key("Shift+F10");
    await fail("collect_captures");
    await clickByPoint(menu("收藏"));
    await shot("18-direct-error");
    await clickByPoint(q(".k-toast[data-front] .k-toast-action"));
    const once = await calls("collect_captures");
    assert.equal(once.length, 2);
    assert.deepEqual(once[0].args, once[1].args);
    assert.deepEqual(once[1].args.ids, ["s1"]);
    await point(2);
    await btn("再收藏到…", tile(2)).click();
    await q(".k-dialog").waitFor();
    await key("Escape");
    await pause(420);
    assert.equal((await calls("collect_captures")).length, 2);
    await clickByPoint(open(2), "right");
    await shot("19-again");
    await clickByPoint(menu("再收藏到…"));
    await choose("图库", "春季");
    await choose("文件夹", "背景");
    await clickByPoint(btn("收藏", q(".k-dialog")));
    const again = await last("collect_captures");
    assert.deepEqual(again.ids, ["s2"]);
    assert.deepEqual(again.destination, { libraryId: "L2", folderId: "G3" });
    await go(640, 480, true);
    await clickByPoint(open(2), "right");
    await clickByPoint(menu("再钉一张"));
    await clickByPoint(open(2), "right");
    await clickByPoint(item(/^提到最前/));
    await checkPins([
      ["s2", "duplicate"],
      ["s2", rec],
    ]);
    await pickTwo();
    await btn("钉住", dock).click();
    await checkPins([
      ["s2", "duplicate"],
      ["s2", rec],
      ["s1", rec],
      ["s2", rec],
    ]);
    await clickByPoint(open(1), "right");
    await shot("20-batch");
    await clickByPoint(menu("钉住（2 张）"));
    await checkPins([
      ["s2", "duplicate"],
      ["s2", rec],
      ["s1", rec],
      ["s2", rec],
      ["s1", rec],
      ["s2", rec],
    ]);
    await btn("退出选择，Esc", dock).click();
    assert.deepEqual(await selected(), []);
    await clickByPoint(q(".capture-day-head").first(), "right");
    await clickByPoint(menu("清理未收藏"));
    await clearMouse();
    await shot("21-clean");
    assert.deepEqual(await q(".capture-tile").evaluateAll((els) => els.map((e) => e.dataset.id)), ["s2", "s6"]);
    await undo.click();
    await pause(620);
    assert.equal(await q(".capture-tile").count(), 10);
    await go(640, 480);
    await pickTwo();
    await p.keyboard.down("Delete");
    await pause(450);
    await p.keyboard.down("Delete");
    await p.keyboard.up("Delete");
    await pause(420);
    assert.equal((await calls("delete_captures")).length, 1);
    assert.equal(await active(), "s3");
    await key("Backspace");
    await pause(530);
    const dels = await calls("delete_captures");
    assert.deepEqual(
      dels.map((c) => c.args.ids),
      [["s1", "s2"], ["s3"]],
    );
    assert.equal(await q(".k-toast-action.is-icon").count(), 1);
    await undo.click();
    await pause(600);
    assert.equal((await last("undo_delete_captures")).token, dels[1].result.token);
    assert.equal(await q(".capture-tile").count(), 8);
    await go(640, 480);
    await pickTwo();
    await btn("删除，Delete", dock).click();
    await pause(550);
    await undo.hover();
    await p.clock.fastForward(8200);
    await pause(500);
    note(
      "expired-under-pointer",
      await q(".k-toast-action.is-icon").count(),
      (await calls("forget_capture_undo")).length,
    );
    assert.equal(await q(".k-toast-action.is-icon").count(), 0);
    assert.equal((await calls("undo_delete_captures")).length, 0);
    for (const state of ["normal", "delayed"]) {
      await go(640, 480, true, state);
      await pickTwo();
      await key("Delete");
      await fail("undo_delete_captures");
      await undo.click();
      await pause(640);
      await q(".k-toast-action.is-icon").last().click();
      await pause(1150);
      assert.equal(await q(".capture-tile").count(), 10);
      const beforeSpace = await active();
      await key("Space");
      await pause(500);
      note("focus-control", state, beforeSpace, await active(), await q(".capture-viewer").count());
    }
  }
  if (variant.startsWith("returns-")) {
    // Finish the remaining list-only entries without touching native windows or the clipboard.
    await go(640, 480);
    await clickByPoint(open(1), "right");
    await clickByPoint(p.getByRole("menuitem", { name: /^查看大图/ }));
    await q(".capture-viewer").waitFor();
    await key("Escape");
    await pause(560);
    assert.equal(await active(), "s1");
    await key("Enter");
    await pause(450);
    await open(3).click({ position: { x: 70, y: 47 }, button: "right" });
    await clickByPoint(p.getByRole("menuitem", { name: /^钉住/ }));
    assert.deepEqual(
      (await calls("pin_capture")).map((c) => c.args),
      [
        { id: "s1", mode: "recallOrPin" },
        { id: "s3", mode: "recallOrPin" },
      ],
    );
    await go(640, 480);
    await point(1);
    await tile(1).getByRole("button", { name: /^删除/ }).click();
    await pause(520);
    assert.deepEqual((await last("delete_captures")).ids, ["s1"]);
    await undo.click();
    await pause(640);
    await clickByPoint(open(2), "right");
    await clickByPoint(p.getByRole("menuitem", { name: /^删除/ }));
    assert.deepEqual((await last("delete_captures")).ids, ["s2"]);
    await undo.click();
    await pause(640);
    await open(1).click({ modifiers: ["Control"] });
    await key("Shift+ArrowDown");
    await clickByPoint(open(1), "right");
    await clickByPoint(p.getByRole("menuitem", { name: /^删除（2 张）/ }));
    assert.deepEqual((await last("delete_captures")).ids, ["s1", "s2"]);
    await undo.click();
    await pause(640);
    assert.equal(await q(".capture-tile").count(), 10);
    await go(640, 480, true);
    await open(1).click({ modifiers: ["Control"] });
    await open(3).click({ position: { x: 60, y: 45 } });
    await fail("slow");
    await btn("收藏", dock).click();
    await open(2).click();
    assert.deepEqual(await selected(), ["s1", "s2", "s3"]);
    await clearMouse();
    await pause(1200);
    await shot("22-late");
    assert.deepEqual((await last("collect_captures")).ids, ["s1", "s3"]);
    assert.deepEqual(await selected(), ["s2"]);
    await go(640, 480, true);
    await open(1).click({ modifiers: ["Control"] });
    await open(3).click({ position: { x: 60, y: 45 } });
    await fail("partial");
    await btn("收藏", dock).click();
    await pause(620);
    assert.deepEqual(await selected(), ["s3"]);
    await btn("收藏", dock).click();
    await clearMouse();
    await pause(640);
    assert.deepEqual(await selected(), []);
    assert.deepEqual(
      (await calls("collect_captures")).map((c) => c.args.ids),
      [["s1", "s3"], ["s3"]],
    );
    note("newest", await q(".k-toast[data-front]").innerText());
    // A fresh direct collection lasts eight seconds because it offers Change location.
    await p.clock.fastForward(8600);
    await pause(560);
    await shot("23-later");
    const remaining = await q(".k-toast[data-front]").allInnerTexts();
    note("remaining", remaining);
    assert.deepEqual(remaining, variant === "returns-before" ? ["无法写入图库"] : []);
  }
  if (variant === "keys") {
    await go(640, 480);
    await open(1).click({ modifiers: ["Control"] });
    await key("Escape");
    await point(2);
    assert.equal(await active(), "s1");
    await key("Delete");
    await pause(500);
    assert.deepEqual((await last("delete_captures")).ids, ["s1"]);
    await undo.click();
    await pause(650);
    await open(1).click({ modifiers: ["Control"] });
    await key("Shift+ArrowDown");
    await key("Backspace");
    await pause(520);
    assert.deepEqual((await last("delete_captures")).ids, ["s1", "s2"]);
    await undo.click();
    await pause(650);
    assert.equal(await q(".capture-tile").count(), 10);
    await go(640, 480, true);
    await point(6);
    const unavailable = btn("收藏", tile(6));
    await unavailable.hover();
    await pause(450);
    await shot("24-disabled");
    assert.equal(await unavailable.getAttribute("aria-disabled"), "true");
    await clickByPoint(unavailable);
    assert.equal((await calls("collect_captures")).length, 0);
  }
  await report();
  assert.deepEqual(
    events.filter((e) => ["error", "warning", "http", "blocked"].includes(e[0])),
    [],
  );
  complete = true;
} finally {
  try {
    await ctx?.close();
  } finally {
    try {
      await server?.close();
    } finally {
      rmSync(profile, { recursive: true, force: true });
    }
  }
  assert(!existsSync(profile) && !listeners() && !own().length && !existsSync("/proc/" + mainPid));
  if (complete) {
    const report = { ...summarize(variant, events), assertionsPassed: true, cleanupVerified: true };
    writeFileSync(out + "/run.json", JSON.stringify(report, null, 2) + "\n");
  }
}

// Only derived observations from the synthetic cases leave this process.
function summarize(variant, events) {
  const scenes = events.filter(([kind]) => kind === "ipc").map(([, data]) => data);
  const calls = scenes.flatMap((scene) => scene.calls);
  const commands = [
    "capture_history", "save_memory", "collect_captures", "move_collected_capture",
    "pin_capture", "delete_captures", "clear_uncollected_captures", "undo_delete_captures",
    "forget_capture_undo", "workspace_top_tags",
  ];
  const report = {
    scenario: variant,
    scenes: scenes.length,
    commands: Object.fromEntries(
      commands.map((name) => [name, calls.filter((c) => c.name === name).length]).filter(([, count]) => count),
    ),
    simulatedRejections: calls.filter((c) => c.error).length,
    missingCommands: scenes.reduce((count, scene) => count + scene.missing.length, 0),
    browserIssues: events.filter(([kind]) => ["error", "warning", "http", "blocked"].includes(kind)).length,
  };
  const partialBatches = [];
  for (const scene of scenes) {
    const [first, next] = scene.calls.filter((c) => c.name === "collect_captures");
    const items = first?.result?.items ?? [];
    const pending = items.filter((i) => i.status === "failed" || i.status === "skipped");
    if (!pending.length || pending.length === items.length) continue;
    const a = first.result.destination;
    const b = next?.result?.destination;
    partialBatches.push({
      saved: items.length - pending.length,
      remaining: pending.length,
      retriedOnlyRemaining:
        next?.args.ids.length === pending.length && pending.every((i) => next.args.ids.includes(i.captureId)),
      sameDestination: a.libraryId === b?.libraryId && a.folderId === b?.folderId,
    });
  }
  if (partialBatches.length) report.partialBatches = partialBatches;
  for (const [kind, value, before, after, count] of events) {
    if (kind === "front" && ["wide", "small", "compact", "private"].includes(value)) {
      report.front ??= {};
      report.front[value] = {
        showsBothCounts: before.includes("已收藏 1 张，1 张没存下"),
        showsCause: before.includes("无法写入图库"),
      };
    }
    if (kind === "remaining") report.noticesAfterRetryTimeout = value.length;
    if (kind === "focus-control") {
      report["focus-control"] ??= [];
      report["focus-control"].push({
        delayMs: value === "delayed" ? 480 : 0,
        beforeSpace: before === "s1" ? "s1" : before === "BODY" ? "BODY" : "other",
        afterSpace: after === "SECTION" ? "SECTION" : after === "BODY" ? "BODY" : "other",
        previewOpen: count === 1,
      });
    }
  }
  return report;
}
