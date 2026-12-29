// Run on Linux with Node 24 and Chromium on PATH. Both checkouts need their locked frontend dependencies.
// The only application data below are synthetic IPC replies. No native commands or external assets are used.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");
const host = "127.0.0.1",
  port = 16849;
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
    id: year + "12" + day + "-093000-abcdef",
    createdAt: { unixMs: Date.UTC(year, 11, day, 1, 30), offsetMinutes: 480 },
    libraries: libs,
    groups: [],
    skipped: [],
  });
  const latest = snap(26),
    old = snap(21);
  const state = (window.lab = { mode, queue: [], calls: [], missing, error: null });
  const list = () => {
    if (state.mode === "long")
      return {
        snapshots: [
          { ...latest, skipped: [{ library: b, reason: { code: "backupLibraryNotRegistered" } }] },
          snap(21, [a, b], 2025),
        ],
        unreadable: [],
      };
    if (state.mode === "slow")
      return new Promise((_, reject) => (state.late = () => reject({ code: "backupFolderRequired" })));
    return { snapshots: [latest, old], unreadable: [] };
  };
  let status = { ...replies.backup_status(), packageExport: null, restoring: null, unregistered: [] };
  const update = async (restoring) => {
    status = { ...status, restoring };
    const { backupStatusMirror, BACKUP_STATUS_KEY } = await import("/src/state/settings.ts");
    backupStatusMirror.accept(BACKUP_STATUS_KEY, status);
  };
  const restore = async ({ snapshotId, into }) => {
    if (state.error === "hold") {
      let stop;
      const wait = new Promise((_, reject) => (stop = reject));
      state.stop = () => stop({ code: "restoreCancelled" });
      await update({ doneBytes: 1024, totalBytes: 3072 });
      try {
        return await wait;
      } finally {
        await update(null);
      }
    }
    if (state.error) throw { code: state.error, detail: "synthetic diagnostic" };
    const check = { checked: 12, problems: [] };
    const chosen = state.mode === "long" && snapshotId === "20251221-093000-abcdef" ? [a, b] : [a];
    const libraries = chosen.map((item) => {
      const name = item.name + (en ? " (restored)" : "（恢复）");
      return { oldId: item.id, library: { id: "copy" + item.id, name, root: into + "/" + name } };
    });
    return {
      snapshotId,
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
    cancel_restore: () => {
      state.stop();
      return null;
    },
    pick_files: () => [pick()],
    import_backups: ({ source }) => source.paths,
    open_package: () => {
      throw { code: "notAKinshokoFile" };
    },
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
  const shot = async (name) => {
    await settle();
    await page.screenshot({ path: path.join(out, side, name + ".png"), scale: "device", animations: "disabled" });
    console.log(side, name);
  };
  const open = async (mode, width, dark, en = false) => {
    await page.setViewportSize({ width, height: width === 640 ? 480 : 800 });
    await page.goto(
      origin +
        "/design/prototype/main-window-material/?variant=now&deep&bar=0" +
        (dark ? "&theme=dark" : "") +
        (en ? "&lang=en" : ""),
    );
    const settings = en ? "Settings" : "设置";
    await button(settings).waitFor({ timeout: 45000 });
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
    into = "D:/找回的图库",
    invalid = source + "/kinshoko-backup";
  const oldId = "20261221-093000-abcdef",
    recentId = "20261226-093000-abcdef";
  const old = /^恢复 .*12月21日 09:30 的备份$/,
    recent = /^恢复 .*12月26日 09:30 的备份$/;
  const err = "请选择自动备份文件夹以外的位置",
    err2 = "备份记录与所选日期不符";
  const receipt = /^恢复自 .*12月21日 09:30 的备份$/;
  const result = async () => {
    await text("已恢复 1 个图库").waitFor();
    assert.equal(await text(receipt).count(), Number(fixed));
    assert.equal((await text("工作参考（恢复）").count()) >= 1, true);
  };

  if (group === "long")
    for (const en of [false, true]) {
      await open("long", 640, !en, en);
      await set({ queue: [source] });
      await click(en ? "Choose folder" : "选文件夹");
      const points = page.locator(".backup-points");
      await points.waitFor();
      await points.scrollIntoViewIfNeeded();
      await shot(en ? "02-en-light" : "01-zh-dark");
      const cols = await points.locator("ul").evaluate((el) => ({
        room: el.clientWidth,
        used: el.scrollWidth,
        times: [...el.querySelectorAll("li>span:last-child")].map((d) => d.textContent),
        names: [...el.querySelectorAll("li>span:first-child")].map((d) => d.textContent.length),
      }));
      console.log("columns", JSON.stringify(cols));
      assert.equal(cols.used <= cols.room + 1, fixed);
      assert.match(cols.times[1], /2025/);
      const choice = button(en ? /^Restore the backup from .*2025.*09:30/ : /^恢复 2025年12月21日 09:30 的备份$/);
      await choice.scrollIntoViewIfNeeded();
      if (en) await shot("03-en-choices");
      await set({ queue: [into] });
      await choice.click();
      await page.locator(".restore-outcome").waitFor();
      assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: "20251221-093000-abcdef", into }]);
      assert.equal(
        await page.getByText(en ? /^Restored from .*2025.*09:30/ : /^恢复自 .*2025年12月21日 09:30 的备份$/).count(),
        Number(fixed),
      );
      if (en) {
        await text("2 libraries restored").waitFor();
        await page.locator(".restore-outcome-head").evaluate((el) => el.scrollIntoView({ block: "center" }));
        await shot("04-en-result");
      }
      await verify();
    }

  if (group === "retry") {
    await open("multi", 640, true);
    await set({ queue: [source, null] });
    await click("选文件夹");
    await click(recent);
    await settle();
    await key("Tab");
    assert(await button(old).evaluate((el) => el === document.activeElement));
    await shot("05-focus");
    assert.deepEqual(await picked("restore_backup_source"), []);
    await set({ queue: [invalid], error: "restoreIntoBackup" });
    await key("Enter");
    await text(err).waitFor();
    await text(err).scrollIntoViewIfNeeded();
    await shot("06-location");
    await set({ queue: [into], error: "snapshotManifestMismatch" });
    await click(recent);
    await text(err2).waitFor();
    assert.equal(await text(err).count(), 0);
    await text(err2).scrollIntoViewIfNeeded();
    await shot("07-second-failure");
    await set({ queue: [into], error: "hold" });
    await click(old);
    await button("取消").waitFor();
    await button("取消").scrollIntoViewIfNeeded();
    assert.equal(await text(err2).count(), Number(!fixed));
    await shot("08-writing");
    await click("取消");
    await button("取消").waitFor({ state: "hidden" });
    await shot("09-cancel");
    assert.equal(await text(err2).count(), Number(!fixed));
    assert.equal((await picked("cancel_restore")).length, 1);
    await set({ queue: [into], error: null });
    await click(old);
    await result();
    assert.equal(await text(err2).count(), Number(!fixed));
    await page.locator(".restore-outcome").scrollIntoViewIfNeeded();
    await shot("10-success");
    assert.deepEqual(await picked("restore_backup_source"), [
      { source, snapshotId: oldId, into: invalid },
      { source, snapshotId: recentId, into },
      { source, snapshotId: oldId, into },
      { source, snapshotId: oldId, into },
    ]);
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
    assert.equal(await text(independent).count(), Number(fixed));
    await page.locator(".backup-settings [role=alert]").last().scrollIntoViewIfNeeded();
    await shot("11-both-errors");
    await set({ error: null });
    await click(old);
    await result();
    assert.equal(await text(independent).count(), Number(fixed));
    assert.equal(await text(err).count(), Number(!fixed));
    await page.locator(".backup-settings [role=alert]").last().scrollIntoViewIfNeeded();
    await shot("12-history-success");
    assert.deepEqual(await picked("restore_backup"), [
      { snapshotId: oldId, into: bad },
      { snapshotId: oldId, into },
    ]);
    assert.equal((await picked("start_backup")).length, 1);
    await verify();
  }

  if (group === "card") {
    await open("slow", 1280, true);
    const card = "E:/冬季参考备份.zip";
    await set({ queue: [source, card, into] });
    await click("选文件夹");
    await settle();
    assert.deepEqual(await picked("backup_source_snapshots"), [{ source }]);
    await key("Escape");
    await button("设置").waitFor();
    await settle();
    await set({ mode: "multi" });
    await key("Control+o");
    await click("恢复…");
    const older = button(/^(?:2026年)?12月21日 09:30$/);
    await older.waitFor();
    await page.evaluate(() => window.lab.late());
    await shot("13-card");
    await older.click();
    await page.getByText(/^已恢复为新图库/).waitFor();
    await shot("14-card-success");
    assert.equal(await text(receipt).count(), 0);
    assert.equal(await page.getByText(/缺少原图，请选择完整备份文件夹/).count(), 0);
    assert.deepEqual(await picked("restore_backup_source"), [{ source: card, snapshotId: oldId, into }]);
    assert.deepEqual(await picked("backup_source_snapshots"), [{ source }, { source: card }]);
    assert.deepEqual(await picked("start_import"), []);
    await verify();
  }
}

async function main() {
  const [baseline, code, dest, option] = process.argv.slice(2);
  assert(baseline && code && dest, "node replay.cjs BEFORE_CHECKOUT AFTER_CHECKOUT EMPTY_OUTPUT");
  const roots = { before: path.resolve(baseline), after: path.resolve(code) };
  const out = path.resolve(dest);
  const local = createRequire(path.join(roots.before, "package.json"));
  const { chromium } = local("playwright");
  const which = (bin) => execFileSync("which", [bin], { encoding: "utf8" }).trim();
  const sockets = () => execFileSync("ss", ["-H", "-lntp", "sport = :" + port], { encoding: "utf8" });
  assert(!sockets(), "port occupied");
  fs.mkdirSync(out, { recursive: true });
  for (const side of Object.keys(roots)) fs.mkdirSync(path.join(out, side));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ksk-settings-"));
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
    const own = fs
      .readFileSync("/proc/self/task/" + process.pid + "/children", "utf8")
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
      assert(["long", "retry", "history", "card"].includes(group));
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
      console.log("verified", side, group, "warnings/errors", notices.length, notices, "unhandled IPC 0");
      assert.deepEqual(notices, []);
    };
    if (option === "--step") {
      const input = require("node:readline").createInterface({ input: process.stdin, terminal: false });
      console.log("ready");
      for await (const line of input) {
        if (line === "close") break;
        try {
          await run(...line.trim().split(" "));
        } catch (e) {
          console.error("step failed", e.name);
          process.exitCode = 1;
        }
        console.log("ready");
      }
      input.close();
    } else {
      for (const side of ["before", "after"])
        for (const group of ["long", "retry", "history", "card"]) await run(side, group);
    }
  } finally {
    try {
      await ctx?.close();
    } finally {
      await server?.close();
      fs.rmSync(profile, { recursive: true, force: true });
      console.log("profile removed", !fs.existsSync(profile), "port released", !sockets());
    }
  }
}
if (require.main === module)
  main().catch((err) => {
    console.error("Replay failed", err.name);
    process.exitCode = 1;
  });
