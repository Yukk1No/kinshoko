// Run on Linux with Node 24 and Chromium on PATH. Both checkouts need their locked frontend dependencies.
// The only application data below are synthetic IPC replies. No native commands or external assets are used.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const host = "127.0.0.1",
  port = 16857;
const origin = "http://" + host + ":" + port;

async function mock({ mode, en }) {
  const { replies, missing } = await import("/design/prototype/main-window-material/backend.ts");
  const a = { id: "L1", name: en ? "Reference" : "工作参考" };
  const b = {
    id: "L2",
    name: en
      ? "WinterLandscapeColorReferenceArchive_Final_2025_v4_SideLight"
      : "秋日森林与雪山远景色彩练习第三次调整保留旧稿和上色过程参考资料合集",
  };
  const snap = (day, libs = [a], year = 2026) => ({
    id: year + "10" + String(day).padStart(2, "0") + "-080000-abcdef",
    createdAt: { unixMs: Date.UTC(year, 9, day, 0, 0), offsetMinutes: 480 },
    libraries: libs,
    groups: [],
    skipped: [],
  });
  const latest = snap(5),
    old = snap(5, [a], 2025);
  const state = (window.lab = { mode, queue: [], calls: [], missing, error: null });
  const list = () => {
    if (state.mode === "long")
      return {
        snapshots: [
          { ...latest, skipped: [{ library: b, reason: { code: "backupLibraryNotRegistered" } }] },
          snap(5, [a, b], 2025),
        ],
        unreadable: [],
      };
    if (state.mode === "sameId" && state.changed)
      return { snapshots: [{ ...latest, createdAt: snap(8).createdAt }, old], unreadable: [] };
    if (state.mode === "rapid") {
      if (!state.failPrior)
        return new Promise((_, reject) => {
          state.failPrior = () => reject({ code: "backupFolderRequired" });
        });
      return { snapshots: [old], unreadable: [] };
    }
    return { snapshots: [latest, old], unreadable: [] };
  };
  let status = { ...replies.backup_status(), packageExport: null, restoring: null, unregistered: [] };
  const update = async (restoring) => {
    status = { ...status, restoring };
    const { backupStatusMirror, BACKUP_STATUS_KEY } = await import("/src/state/settings.ts");
    backupStatusMirror.accept(BACKUP_STATUS_KEY, status);
  };
  const restore = async ({ snapshotId, into }) => {
    if (state.mode === "lateCancel") {
      const waiting = new Promise((resolve) => {
        state.finish = resolve;
      });
      await update({ doneBytes: 1024, totalBytes: 3072 });
      await waiting;
      await update(null);
    }
    if (state.error) throw { code: state.error, detail: "synthetic diagnostic" };
    const check = { checked: 5, problems: [] };
    const chosen = state.mode === "long" && snapshotId === "20251005-080000-abcdef" ? [a, b] : [a];
    const libraries = chosen.map((item) => {
      const name = item.name + (en ? " (restored)" : "（恢复）");
      return { oldId: item.id, library: { id: "copy" + item.id, name, root: into + "/" + name } };
    });
    return {
      snapshotId: state.mode === "conflict" ? latest.id : snapshotId,
      libraries,
      groups: [],
      unregistered: null,
      check: { originals: check, curation: check, groups: { checked: 0, problems: [] } },
    };
  };
  const pick = () => {
    if (!state.queue.length) throw Error("unexpected picker");
    return state.queue.shift();
  };
  const fixtures = {
    backup_status: () => status,
    backup_snapshots: list,
    backup_source_snapshots: list,
    backup_preview: () => ({
      scope: { libraries: [a], groups: [], steps: [], uncovered: [] },
      estimate: { totalBytes: 3145728, newBytes: 2048, originals: 12, newOriginals: 1, unavailable: [] },
      targetAvailable: true,
      targetFreeBytes: 123456789,
    }),
    set_backup_target: ({ target }) =>
      (status = {
        ...status,
        plan: { ...status.plan, target, lastSuccess: latest.createdAt, lastSnapshot: latest.id },
      }),
    start_backup: () => {
      throw { code: "backupTargetDiskFull" };
    },
    pick_folder: pick,
    restore_backup: restore,
    restore_backup_source: restore,
    cancel_restore: () =>
      new Promise((_, reject) => {
        state.failCancel = () => reject({ code: "system", detail: "synthetic diagnostic" });
        state.finish();
      }),
  };
  for (const [name, reply] of Object.entries(fixtures))
    replies[name] = (args) => {
      state.calls.push([name, args]);
      return reply(args);
    };
}

async function capture(page, side, out, group) {
  const fixed = side === "after";
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const key = (name) => page.keyboard.press(name);
  const text = (name) => page.getByText(name, { exact: true });
  const set = (opts) =>
    page.evaluate((opts) => {
      Object.assign(window.lab, opts);
    }, opts);
  const picked = (command) =>
    page.evaluate((c) => window.lab.calls.filter(([k]) => k === c).map(([, a]) => a), command);
  const settle = () =>
    page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 18; i++) await new Promise(requestAnimationFrame);
    });
  const metrics = (page.captureSession ??= await page.context().newCDPSession(page));
  let layout;
  const verifySize = async () =>
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight, Math.round(devicePixelRatio * 100) / 100]), [
      layout.width,
      layout.height,
      layout.deviceScaleFactor,
    ]);
  const shot = async (name) => {
    await settle();
    await verifySize();
    const { data } = await metrics.send("Page.captureScreenshot", { format: "png", fromSurface: true });
    const png = Buffer.from(data, "base64");
    assert.deepEqual(
      [png.readUInt32BE(16), png.readUInt32BE(20)],
      [layout.width * layout.deviceScaleFactor, layout.height * layout.deviceScaleFactor],
    );
    fs.writeFileSync(path.join(out, side, name + ".png"), png);
    console.log(side, name);
  };
  const open = async (mode, width, dark, en = false, zoom = 1) => {
    const height = width === 640 ? 480 : 800;
    layout = { width: width / zoom, height: height / zoom, deviceScaleFactor: 2 * zoom, mobile: false };
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await metrics.send("Emulation.setDeviceMetricsOverride", layout);
    await page.goto(
      origin +
        "/design/prototype/main-window-material/?variant=now&deep&bar=0" +
        (dark ? "&theme=dark" : "") +
        (en ? "&lang=en" : ""),
    );
    const settings = en ? "Settings" : "设置";
    await button(settings).waitFor({ timeout: 45000 });
    await verifySize();
    await page.evaluate(mock, { mode, en });
    await click(settings);
    await page.getByRole("tab", { name: en ? "Backup" : "备份", exact: true }).click();
    await button(en ? "Choose folder" : "选文件夹").waitFor();
    await settle();
  };
  const verify = async () => {
    assert.deepEqual(await page.evaluate(() => [...window.lab.missing]), []);
    assert.deepEqual(await page.evaluate(() => window.lab.queue), []);
  };
  const source = "F:/外接盘/冬季参考备份",
    into = "D:/找回的图库";
  const oldId = "20251005-080000-abcdef";
  const old = /^恢复 2025年10月5日 08:00 的备份$/;
  const err = "请选择自动备份文件夹以外的位置";
  const receipt = fixed ? /^所选备份：2025年10月5日 08:00$/ : /^恢复自 2025年10月5日 08:00 的备份$/;
  const result = async () => {
    await text("已恢复 1 个图库").waitFor();
    await text(receipt).waitFor();
  };
  if (["en", "zh", "zoom", "high"].includes(group)) {
    const en = group !== "zh";
    const zoom = group === "zoom" ? 1.25 : group === "high" ? 1.6 : 1;
    await open("long", 640, !en, en, zoom);
    await set({ queue: [source, null, into] });
    await click(en ? "Choose folder" : "选文件夹");
    const points = page.locator(".backup-points");
    await points.waitFor();
    await settle();
    await points.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(group + "-points");
    if (fixed && group === "high") {
      await points.locator("ul").evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("high-list");
    }
    const dates = page.locator(".backup-snapshots button");
    const latest = dates.first(),
      older = dates.nth(1);
    console.log(
      group,
      await points.locator("ul").evaluate((el) => [el.clientWidth, el.scrollWidth]),
      await dates.allInnerTexts(),
    );
    assert.match(await older.innerText(), /2025/);
    assert.notEqual(await older.innerText(), await latest.innerText());
    await latest.click();
    await settle();
    await key("Tab");
    assert(await older.evaluate((el) => document.activeElement === el));
    await older.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(group + "-dates");
    assert.deepEqual(await picked("restore_backup_source"), []);
    await key("Enter");
    await page.locator(".restore-outcome").waitFor();
    assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: oldId, into }]);
    const caption = en
      ? fixed
        ? /^Selected backup: Oct 5, 2025, 08:00 AM$/
        : /^Restored from the Oct 5, 2025, 08:00 AM backup$/
      : receipt;
    await text(caption).waitFor();
    await text(caption).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot(group + "-result");
    await verify();
  }
  if (group === "conflict") {
    await open("conflict", 640, true);
    await set({ queue: [source, into] });
    await click("选文件夹");
    await click(old);
    await text("已恢复 1 个图库").waitFor();
    assert.equal(await page.getByText(/所选备份：|恢复自/).count(), 0);
    assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: oldId, into }]);
    await shot("conflict");
    await verify();

    await open("sameId", 640, true);
    await set({ queue: [source, into] });
    await click("选文件夹");
    const current = button(/^恢复 (2026年)?10月5日 08:00 的备份$/);
    await current.waitFor();
    await set({ changed: true });
    await current.click();
    await text(/^所选备份：(2026年)?10月5日 08:00$/).waitFor();
    await text("已恢复 1 个图库").waitFor();
    assert.equal((await picked("backup_source_snapshots")).length, 1);
    assert.equal(await page.getByText(/10月8日/).count(), 0);
    assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: "20261005-080000-abcdef", into }]);
    await shot("same-id");
    await verify();

    await open("lateCancel", 640, true);
    await set({ queue: [source, into] });
    await click("选文件夹");
    await click(old);
    await button("取消").waitFor();
    await button("取消").scrollIntoViewIfNeeded();
    await shot("writing");
    await click("取消");
    await result();
    await page.evaluate(() => window.lab.failCancel());
    await settle();
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal((await picked("cancel_restore")).length, 1);
    assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: oldId, into }]);
    await text(receipt).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("late-cancel");
    await verify();

    await open("rapid", 640, false);
    const next = "H:/新来源";
    await set({ queue: [source, next, into] });
    await click("选文件夹");
    await settle();
    assert.equal((await picked("backup_source_snapshots")).length, 1);
    await click("选文件夹");
    await result();
    await page.evaluate(() => window.lab.failPrior());
    await settle();
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal((await picked("backup_source_snapshots")).length, 2);
    assert.deepEqual(await picked("restore_backup_source"), [{ source: next, snapshotId: oldId, into }]);
    await text(receipt).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("late-list");
    await verify();
  }
  if (group === "history") {
    await open("multi", 1280, false);
    const target = "E:/每日备份",
      bad = target + "/kinshoko-backup";
    await set({ queue: [target, bad, into] });
    await click("开启");
    await click("备份");
    const independent = "备份磁盘空间不足";
    await text(independent).waitFor();
    await click("历史");
    await set({ error: "restoreIntoBackup" });
    await click(old);
    await text(err).waitFor();
    await text(err).scrollIntoViewIfNeeded();
    assert.equal(await text(independent).count(), 1);
    await page.locator(".backup-settings [role=alert]").last().scrollIntoViewIfNeeded();
    await shot("both-errors");
    await set({ error: null });
    await click(old);
    await result();
    assert.equal(await text(independent).count(), 1);
    assert.equal(await text(err).count(), 0);
    await page.locator(".backup-settings [role=alert]").last().scrollIntoViewIfNeeded();
    await shot("history-result");
    assert.deepEqual(await picked("restore_backup"), [
      { snapshotId: oldId, into: bad },
      { snapshotId: oldId, into },
    ]);
    assert.equal((await picked("start_backup")).length, 1);
    await verify();
  }
}

async function main() {
  const [baseline, code, dest] = process.argv.slice(2);
  assert(baseline && code && dest, "node replay.cjs BEFORE_CHECKOUT AFTER_CHECKOUT EMPTY_OUTPUT");
  const roots = { before: path.resolve(baseline), after: path.resolve(code) };
  const out = path.resolve(dest);
  const local = createRequire(path.join(roots.before, "package.json"));
  const { chromium } = local("playwright");
  const which = (bin) => execFileSync("which", [bin], { encoding: "utf8" }).trim();
  const sockets = () => execFileSync("ss", ["-H", "-lntp", "sport = :" + port], { encoding: "utf8" });
  assert(!sockets(), "port occupied");
  fs.mkdirSync(out, { recursive: true });
  assert.equal(fs.readdirSync(out).length, 0, "needs an empty output directory");
  for (const side of Object.keys(roots)) fs.mkdirSync(path.join(out, side));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ksk-selected-"));
  let ctx, server, current, page;
  let notices = [];
  try {
    ctx = await chromium.launchPersistentContext(profile, {
      executablePath: which("chromium"),
      headless: true,
      deviceScaleFactor: 2,
      viewport: { width: 1280, height: 800 },
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
      args: ["--disable-background-networking"],
    });
    const own = execFileSync("ps", ["--ppid", String(process.pid), "-o", "pid="], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter((n) => /^\d+$/.test(n))
      .filter((pid) => {
        try {
          const args = fs.readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0");
          return (
            args.includes("--user-data-dir=" + profile) &&
            !args.some((s) => s.startsWith("--type=")) &&
            args.some((s) => s.startsWith("--headless"))
          );
        } catch {
          return false;
        }
      });
    assert.equal(own.length, 1);
    console.log("driver", process.pid, "browser", own[0], "temporary profile verified");
    await ctx.route("**/*", (route) =>
      route
        .request()
        .url()
        .startsWith(origin + "/")
        ? route.continue()
        : route.abort(),
    );
    page = ctx.pages()[0];
    page.setDefaultTimeout(10000);
    page.on("pageerror", (err) => notices.push("pageerror " + err.name));
    page.on("console", (m) => {
      if (["warning", "error"].includes(m.type()))
        notices.push(
          m.type() +
            " " +
            m
              .text()
              .split("\n")[0]
              .replace(/https?:\/\/\S+|\/(?:workspace|tmp|home)\/\S+/g, "(location)")
              .slice(0, 125),
        );
    });
    const run = async (side, group) => {
      assert(["before", "after"].includes(side));
      assert(["en", "zoom", "high", "zh", "history", "conflict"].includes(group));
      if (current !== side) {
        await page.goto("about:blank");
        await server?.close();
        const root = roots[side];
        process.chdir(root);
        const { createServer } = await import(createRequire(path.join(root, "package.json")).resolve("vite"));
        server = await createServer({
          configFile: path.join(root, "design/prototype/main-window-material/vite.config.ts"),
          root,
          server: { host, port, strictPort: true, open: false },
          logLevel: "error",
        });
        await server.listen();
        assert(sockets().includes(host + ":" + port) && sockets().includes("pid=" + process.pid + ","));
        current = side;
        console.log("Vite", current, process.pid, host, port);
      }
      notices = [];
      await capture(page, side, out, group);
      assert.deepEqual(notices, []);
      console.log("verified", side, group, "warnings/errors 0, unhandled IPC 0");
    };
    for (const group of ["zoom", "zh", "high", "en"]) await run("before", group);
    for (const group of ["zoom", "zh", "en", "history", "conflict", "high"]) await run("after", group);
  } finally {
    try {
      await ctx?.close();
    } finally {
      try {
        await server?.close();
      } finally {
        fs.rmSync(profile, { recursive: true, force: true });
      }
      console.log("profile removed", !fs.existsSync(profile), "port released", !sockets());
    }
  }
}
if (require.main === module)
  main().catch((err) => {
    console.error("Replay failed", err.name, err.code, err.stack.match(/replay\.cjs:\d+:\d+/)?.[0]);
    process.exitCode = 1;
  });
