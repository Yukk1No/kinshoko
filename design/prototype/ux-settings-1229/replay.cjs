// From an isolated checkout: node replay.cjs before|after
// Only the App sample backend is used. No native file pickers, files, or accounts.
const { chromium } = require("playwright"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = "http://127.0.0.1:16739";
async function mock({ mode, auto }) {
  const { replies, missing } = await import("/design/prototype/main-window-material/backend.ts");
  const { view, planNames } = await import("/src/backup/BackupFileRestore.fixtures.ts");
  const a = { id: "L1", name: "工作参考" },
    b = { id: "L2", name: "秋日森林与雪山远景色彩练习第三次调整保留旧稿和上色过程参考资料合集" };
  const snap = (day, libs = [a]) => ({
    id: "202612" + day + "-093000-abcdef",
    createdAt: { unixMs: Date.UTC(2026, 11, day, 1, 30), offsetMinutes: 480 },
    libraries: libs,
    groups: [],
    skipped: [],
  });
  const latest = snap(26),
    old = snap(21);
  const problem = {
    id: "20261218-093000-abcdef",
    createdAt: { unixMs: Date.UTC(2026, 11, 18, 9, 30), offsetMinutes: 0 },
    reason: { code: "snapshotManifestMismatch" },
  };
  const state = (window.lab = { mode, queue: [], calls: [], missing, fail: null });
  function list() {
    switch (state.mode) {
      case "empty":
        return { snapshots: [], unreadable: [] };
      case "single":
        return { snapshots: [old], unreadable: [] };
      case "broken":
        return { snapshots: [], unreadable: [problem] };
      case "pool":
        throw { code: "backupFolderRequired" };
      case "loading":
        return new Promise((resolve) => (state.finish = () => resolve({ snapshots: [latest, old], unreadable: [] })));
      case "long":
        return {
          snapshots: [
            { ...latest, skipped: [{ library: b, reason: { code: "backupLibraryNotRegistered" } }] },
            snap(21, [a, b]),
          ],
          unreadable: [problem],
        };
      default:
        return { snapshots: [latest, old], unreadable: [] };
    }
  }
  const status = { ...replies.backup_status(), packageExport: null, restoring: null, unregistered: [] };
  const initial = structuredClone(status);
  if (auto)
    Object.assign(status.plan, { target: "E:/每日备份", lastSuccess: latest.createdAt, lastSnapshot: latest.id });
  function pick() {
    if (!state.queue.length) throw Error("unplanned picker");
    return state.queue.shift();
  }
  function restore({ snapshotId, into, selection }) {
    if (state.fail === "hold")
      return new Promise((_, reject) => (state.stop = () => reject({ code: "restoreCancelled" })));
    if (state.fail) throw { code: state.fail };
    const check = { checked: 12, problems: [] };
    const libs = selection ? view().preview.snapshot.libraries.filter((l) => selection.libraries.includes(l.id)) : [a];
    return {
      snapshotId: snapshotId || "s1",
      libraries: libs.map((l) => ({
        oldId: l.id,
        library: { id: "copy" + l.id, name: l.name + "（恢复）", root: into + "/" + l.name + "（恢复）" },
      })),
      groups: [],
      unregistered: null,
      check: { originals: check, curation: check, groups: { checked: 0, problems: [] } },
    };
  }
  const fixtures = {
    backup_status: () => initial,
    backup_snapshots: list,
    backup_source_snapshots: list,
    backup_preview: () => ({
      scope: { libraries: [a], groups: [], steps: [], uncovered: [] },
      estimate: { totalBytes: 3145728, newBytes: 2048, originals: 12, newOriginals: 1, unavailable: [] },
      targetAvailable: true,
      targetFreeBytes: 123456789,
    }),
    set_backup_target: ({ target }) => ({ ...status, plan: { ...status.plan, target } }),
    start_backup: () => null,
    pick_folder: pick,
    pick_backup_file: pick,
    open_package: ({ path }) => ({ kind: "backup", view: view({ path, settingsDefault: false }) }),
    plan_restore_names: planNames(),
    restore_backup: restore,
    restore_backup_source: restore,
    restore_backup_file: restore,
    cancel_restore: () => {
      state.stop();
      return null;
    },
    export_backup_file: ({ path }) => ({
      path,
      packageId: "p1",
      snapshotId: "s1",
      bytes: 3145728,
      originals: 12,
      libraries: [a],
      groups: [],
      settings: true,
      uncovered: [],
    }),
    pick_application_settings: pick,
    preview_application_settings: () => ({ fingerprint: "demo", safeMode: true }),
    export_application_settings: () => null,
    share_export_preview: () => ({
      libraryName: a.name,
      imageCount: 12,
      totalBytes: 3145728,
      skippedSections: [],
      smartFolderNeeds: [],
    }),
    pick_share_export_path: pick,
    export_share_package: () => null,
  };
  for (const [name, fn] of Object.entries(fixtures))
    replies[name] = (args) => {
      state.calls.push([name, args]);
      return fn(args);
    };
}

async function study(p, dir, out) {
  p.setDefaultTimeout(12000);
  const role = (role, name) => p.getByRole(role, { name, exact: true }),
    btn = (name) => role("button", name),
    click = (name) => btn(name).click(),
    key = (k) => p.keyboard.press(k);
  const set = (opts) => p.evaluate((o) => Object.assign(window.lab, o) && null, opts);
  const calls = () => p.evaluate(() => window.lab.calls);
  const source = "F:/外接盘/冬季参考备份",
    into = "D:/找回的图库";
  const go = async (mode = "multi", width = 1280, height = 800, dark = false, auto = true) => {
    await p.setViewportSize({ width, height });
    await p.goto(root + "/design/prototype/main-window-material/?variant=now&deep&bar=0" + (dark ? "&theme=dark" : ""));
    await btn("设置").waitFor({ timeout: 30000 });
    await p.evaluate(mock, { mode, auto });
  };
  const settle = async () =>
    p.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 24; i++) await new Promise(requestAnimationFrame);
    });
  const shot = async (name, loc) => {
    await settle();
    await (loc || p).screenshot({ path: path.join(out, name + ".png"), animations: "disabled", scale: "device" });
  };
  const open = async (...args) => {
    await go(...args);
    await click("设置");
    await role("tab", "备份").click();
    await btn("选文件夹").waitFor();
    await settle();
  };
  const folder = async (mode = "multi", ...queue) => {
    await set({ mode, queue: [source, ...queue] });
    await click("选文件夹");
    await settle();
  };

  const day = (n) => new RegExp("^恢复 .*12月" + n + "日 09:30 的备份$");
  const fixed = dir === "after";
  const receipt = async () => {
    const matches = p.getByText(/^恢复自 .*12月21日 09:30 的备份$/);
    assert.equal(await matches.count(), fixed ? 1 : 0);
  };
  const oldId = "20261221-093000-abcdef";
  const invalid = source + "/kinshoko-backup";
  const err = "请选择自动备份文件夹以外的位置";

  const verify = async () => assert.deepEqual(await p.evaluate(() => [...lab.missing]), []);
  const picked = async (n) => (await calls()).filter(([name]) => name === n).map(([, args]) => args);
  const hasError = async () => (await p.getByText(err, { exact: true }).count()) > 0;
  const checkResult = async () => {
    await p.getByText("已恢复 1 个图库", { exact: true }).waitFor();
    assert.equal(await hasError(), !fixed, "旧位置报错是否与当前结果冲突");
  };
  await open("multi", 1280, 800, false, false);
  await shot("01-home");
  await folder("multi", null);
  await shot("02-dates");
  await click(day(21));
  await shot("03-cancel");
  assert.equal((await picked("restore_backup_source")).length, 0);
  await set({ queue: [into] });
  await btn(day(26)).focus();
  await key("Tab");
  await key("Enter");
  await shot("04-done");
  await receipt();
  assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: oldId, into }]);
  await set({ queue: ["E:/备份.ksk", into] });
  await click("选文件");
  await btn("选择存放位置").waitFor();
  await shot("05-file", p.locator(".k-set-main").last());
  await role("checkbox", "雨景").press("Space");
  await role("checkbox", "练习").press("Space");
  await click("选择存放位置");
  await click("恢复");
  await btn("完成").waitFor();
  assert.deepEqual(await picked("restore_backup_file"), [
    { path: "E:/备份.ksk", packageId: "p1", selection: { libraries: ["A"], groups: [], names: {} }, into },
  ]);
  await click("完成");
  await set({
    queue: [null, "E:/工作.ksk", "F:/偏好.kinshoko-settings", null, "E:/新偏好.kinshoko-settings", null, "E:/每日备份"],
  });
  for (const save of [false, true]) {
    await click("存为文件");
    await role("checkbox", "私人收藏").press("Space");
    await click("下一步");
    await settle();
    assert.equal((await calls()).filter((c) => c[0] === "export_backup_file").length, Number(save));
  }
  await click("恢复…");
  await role("group", "确认替换偏好设置").waitFor();
  await shot("06-settings", role("group", "确认替换偏好设置"));
  await click("取消");
  await click("导出");
  await click("导出");
  await click("开启");
  await click("开启");
  await settle();

  assert.deepEqual(await picked("export_backup_file"), [{ path: "E:/工作.ksk", libraries: ["L1"] }]);
  assert.deepEqual(await picked("export_application_settings"), [{ path: "E:/新偏好.kinshoko-settings" }]);
  assert.deepEqual(await picked("set_backup_target"), [{ target: "E:/每日备份" }]);
  await set({ queue: [null, into] });
  await click("历史");
  await btn(day(21)).scrollIntoViewIfNeeded();
  await shot("07-history", p.locator(".backup-restore").last());
  await click(day(21));
  assert(!(await calls()).some((c) => c[0] === "restore_backup"));
  await click(day(21));
  await settle();
  assert.deepEqual((await calls()).find((c) => c[0] === "restore_backup")[1], {
    snapshotId: "20261221-093000-abcdef",
    into,
  });
  await click("关闭设置");
  await settle();
  await p.getByText("工作参考", { exact: true }).first().hover();

  await click("工作参考 的操作");
  await p.getByText("导出图库…", { exact: true }).click();
  await btn("选择位置…").waitFor();
  await shot("08-share", role("dialog", "导出图库"));
  await set({ queue: [null, "F:/分享.ksk"] });
  await role("checkbox", "来源链接").press("Space");
  await click("选择位置…");
  await settle();
  assert.equal((await picked("export_share_package")).length, 0);
  assert.equal(await role("checkbox", "来源链接").getAttribute("aria-checked"), "false");
  await click("选择位置…");
  await settle();
  const [share] = await picked("export_share_package");
  assert.equal(share.libraryId, "L1");
  assert.equal(share.path, "F:/分享.ksk");
  assert.deepEqual(share.options, { includeNotes: true, includeSourceLinks: false });
  await verify();
  console.log("desktop PASS");
  const bounds = async () =>
    p.locator(".backup-points ul").evaluate((el) => {
      const r = el.getBoundingClientRect(),
        items = [...el.querySelectorAll("li span")].map((s) => s.getBoundingClientRect());
      return {
        room: el.clientWidth,
        used: el.scrollWidth,
        dates: items.filter((_, i) => i % 2).map((d) => [Math.round(d.left - r.left), Math.round(d.right - r.left)]),
        inside: items.every((d) => d.left >= r.left - 1 && d.right <= r.right + 1),
      };
    });

  const checkBounds = async () => {
    const result = await bounds();
    console.log("date bounds", result);
    assert.equal(result.inside && result.used <= result.room + 1, fixed, "图库名把可恢复日期挤出列表");
  };
  await open("multi", 640, 480, true, false);
  await folder("long");
  await shot("09-long");
  await shot("09-detail", p.locator(".backup-points"));
  await checkBounds();
  await verify();
  await open("multi", 640, 480, true, false);
  await shot("10-narrow");
  await folder("empty");
  await shot("11-empty");
  await folder("broken");
  await shot("12-broken");
  await folder("pool");
  await shot("13-pool");
  await folder("loading");
  await shot("14-loading");
  await p.evaluate(() => lab.finish());
  await btn(day(26)).waitFor();
  await shot("15-choice");
  await set({ queue: [null, into, into, into] });
  await btn(day(26)).focus();
  await key("Tab");
  assert(await btn(day(21)).evaluate((el) => el === document.activeElement));
  await key("Enter");
  await shot("16-cancel");
  assert(!(await calls()).some(([n]) => n === "restore_backup_source"));
  await set({ fail: "restoreIntoBackup", queue: [invalid, into, into] });
  await click(day(21));
  await shot("17-rejected");
  assert(await hasError());
  await set({ fail: "hold" });
  await click(day(21));

  const progress = async (restoring) =>
    p.evaluate(async (restoring) => {
      const { backupStatusMirror: m, BACKUP_STATUS_KEY: k } = await import("/src/state/settings.ts");
      m.accept(k, { ...m.snapshot(k).value, restoring });
    }, restoring);
  await progress({ doneBytes: 1024, totalBytes: 3072 });
  await btn("取消").waitFor();
  await shot("18-progress");
  assert.equal(await hasError(), !fixed);
  await click("取消");
  await progress(null);
  await shot("19-aborted");
  await set({ fail: null });
  await click(day(21));
  await shot("20-result");
  await receipt();

  await checkResult();
  await shot("20-detail", p.locator(".backup-file-settings"));
  assert.deepEqual(
    await picked("restore_backup_source"),
    [invalid, into, into].map((into) => ({ source, snapshotId: oldId, into })),
  );
  assert.equal((await picked("cancel_restore")).length, 1);
  await verify();
  await open("single", 640, 480, false, false);
  await folder("single", null);
  await shot("21-single-cancel");
  assert.equal((await picked("restore_backup_source")).length, 0);
  await folder("single", into);
  await shot("22-single-success");
  await receipt();
  assert.deepEqual(await picked("restore_backup_source"), [{ source, snapshotId: oldId, into }]);
  await verify();
  console.log("narrow PASS");
  await open("multi", 1280, 800, false, true);
  await set({ queue: ["E:/每日备份", "E:/每日备份/kinshoko-backup", into] });
  await click("开启");
  await click("历史");
  await set({ fail: "restoreIntoBackup" });
  await click(day(21));
  await p.getByText(err, { exact: true }).waitFor();
  await p.getByText(err, { exact: true }).scrollIntoViewIfNeeded();
  await shot("23-history-error");
  await set({ fail: null });
  await click(day(21));
  await p.getByText("已恢复 1 个图库", { exact: true }).waitFor();
  await p
    .locator(".k-set-main")
    .last()
    .evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shot("24-history-done");
  await receipt();
  assert.equal((await p.getByText(err, { exact: true }).count()) > 0, !fixed);
  assert.deepEqual(
    (await calls()).filter(([name]) => name === "restore_backup").map(([, args]) => args),
    ["E:/每日备份/kinshoko-backup", into].map((into) => ({ snapshotId: "20261221-093000-abcdef", into })),
  );
  await verify();
  await open("long", 640, 480, false, true);
  await set({ queue: ["E:/每日备份"] });
  await click("开启");
  await click("历史");
  await p.locator(".backup-points").scrollIntoViewIfNeeded();
  await shot("25-history-long");
  const result = await bounds();
  console.log("history bounds", result);
  assert.equal(result.inside, fixed);
  await verify();
  await open("multi", 1280, 800, true, false);
  await folder("long");
  await shot("26-desktop-long");
  console.log("desktop bounds", await bounds());
  await verify();
  console.log("history PASS");
  if (fixed) {
    await open("empty", 840, 520, false, false);
    await set({ queue: ["E:/每日备份", null] });
    await click("开启");
    await click("历史");
    await p.getByText("备份位置里还没有完整的备份。", { exact: true }).scrollIntoViewIfNeeded();
    await shot("27-auto-empty");
    await click("更换");
    assert.equal((await calls()).filter(([n]) => n === "set_backup_target").length, 1);
    await p.evaluate(async () => {
      const { replies } = await import("/design/prototype/main-window-material/backend.ts");
      const { backupStatusMirror: m, BACKUP_STATUS_KEY: k } = await import("/src/state/settings.ts");
      replies.set_backup_selection = ({ selection }) => {
        lab.calls.push(["set_backup_selection", { selection }]);
        const s = m.snapshot(k).value;
        return { ...s, plan: { ...s.plan, selection } };
      };
      replies.start_backup = () => {
        lab.calls.push(["start_backup", {}]);
        m.accept(k, { ...m.snapshot(k).value, running: { done: 3, total: 10 } });
        return null;
      };
      replies.restore_application_settings = (args) => {
        lab.calls.push(["restore_application_settings", args]);
        return { settings: replies.shell_settings(), safeMode: true, problems: [] };
      };
    });
    await role("combobox", "备份范围").click();
    await role("option", "所选图库").click();
    await role("checkbox", "工作参考").press("Space");
    await click("备份");
    await settle();
    const scope = (await calls()).filter(([n]) => n === "set_backup_selection").at(-1)[1];
    assert.deepEqual(scope.selection, { kind: "libraries", ids: ["L1"], includeLinked: true });
    assert.equal((await calls()).filter(([n]) => n === "start_backup").length, 1);
    await shot("28-auto-running");
    await p.evaluate(async () => {
      const { backupStatusMirror: m, BACKUP_STATUS_KEY: k } = await import("/src/state/settings.ts");
      const s = m.snapshot(k).value;
      m.accept(k, {
        ...s,
        running: null,
        plan: {
          ...s.plan,
          lastSuccess: { unixMs: Date.UTC(2026, 11, 26, 1, 30), offsetMinutes: 480 },
          lastSnapshot: "20261226-093000-abcdef",
        },
      });
    });
    await set({ queue: ["F:/偏好.kinshoko-settings"] });
    await click("恢复…");
    await click("替换偏好设置");
    await settle();
    assert.deepEqual((await calls()).find(([n]) => n === "restore_application_settings")[1], {
      source: { kind: "file", path: "F:/偏好.kinshoko-settings" },
      fingerprint: "demo",
    });
    await p.getByText("进阶选项", { exact: true }).click();
    await role("textbox", "偏好设置备份文件").fill("F:/另一份.kinshoko-settings");
    await click("读取");
    await btn("取消").waitFor();
    await shot("29-preferences");
    await click("取消");
    assert.equal((await calls()).filter(([n]) => n === "restore_application_settings").length, 1);
    console.log("more PASS", await p.evaluate(() => [...lab.missing]));
    await verify();
    await open("multi", 840, 520, true, false);
    await set({ queue: [null, "E:/备份.ksk", null] });
    await click("选文件");
    await settle();
    assert.equal((await calls()).filter(([n]) => n === "open_package").length, 0);
    await click("选文件");
    await btn("选择存放位置").waitFor();
    await settle();
    await click("选择存放位置");
    assert(await btn("恢复").isDisabled());
    await shot("30-file-cancel");
    await click("取消");
    await settle();
    assert.equal((await calls()).filter(([n]) => n === "restore_backup_file").length, 0);
    assert(await btn("选文件").evaluate((el) => el === document.activeElement));
    await click("存为文件");
    await role("dialog", "要备份的图库").waitFor();
    await key("Escape");
    await settle();
    assert.equal((await calls()).filter(([n]) => n === "export_backup_file").length, 0);
    await btn("选文件夹").waitFor();
    await set({ queue: [null] });
    await click("选文件夹");
    assert.equal((await calls()).filter(([n]) => n === "backup_source_snapshots").length, 0);
    console.log("key PASS", await p.evaluate(() => [...lab.missing]));
    await verify();
    await open("multi", 840, 520, true, false);
    await set({ queue: ["E:/每日备份", "E:/每日备份/kinshoko-backup", "G:/新位置"] });
    await click("开启");
    await click("历史");
    await set({ fail: "restoreIntoBackup" });
    await click(day(21));
    await p.getByText("请选择自动备份文件夹以外的位置", { exact: true }).waitFor();
    await p.evaluate(async () => {
      const { replies } = await import("/design/prototype/main-window-material/backend.ts");
      replies.start_backup = () => {
        throw { code: "backupTargetDiskFull" };
      };
    });
    await click("备份");
    await p.getByText("备份磁盘空间不足", { exact: true }).waitFor();
    assert.equal(await p.getByRole("alert").count(), 2);
    await set({ fail: null, queue: [into] });
    await click(day(21));
    await p.getByText("已恢复 1 个图库", { exact: true }).waitFor();
    assert.equal(await p.getByText("请选择自动备份文件夹以外的位置", { exact: true }).count(), 0);
    assert.equal(await p.getByText("备份磁盘空间不足", { exact: true }).count(), 1);
    await click("历史");
    await set({ fail: "restoreIntoBackup", queue: ["E:/每日备份/kinshoko-backup", "G:/新位置"] });
    await click(day(21));
    await p.getByText("请选择自动备份文件夹以外的位置", { exact: true }).waitFor();
    await click("更换");
    await settle();
    assert.equal(await btn(day(21)).count(), 0);
    assert.equal(await p.getByText("请选择自动备份文件夹以外的位置", { exact: true }).count(), 0);
    await set({ fail: null });
    await folder("loading");
    await folder("empty");
    await p.evaluate(() => lab.finish());
    await settle();
    assert.equal(await p.getByText("备份位置里还没有完整的备份。", { exact: true }).count(), 1);
    await folder("multi", null, null);
    await btn(day(21)).dblclick();
    await settle();
    assert.equal((await calls()).filter((c) => c[0] === "restore_backup_source").length, 0);
    console.log("extra", await p.evaluate(() => [...lab.missing]));
    await verify();
    await open("long", 640, 480, false, false);
    await p.evaluate(async () => {
      const { replies } = await import("/design/prototype/main-window-material/backend.ts");
      const list = replies.backup_source_snapshots({ source: "F:/外接盘/冬季参考备份" });
      const project = "WinterLandscapeColorReferenceArchive_Final_2025_v4_SideLight";
      list.snapshots[0].skipped[0].library.name = project;
      list.snapshots[1].libraries[1].name = project;
      list.snapshots[1].id = "20251221-093000-abcdef";
      list.snapshots[1].createdAt.unixMs = Date.UTC(2025, 11, 21, 1, 30);
      replies.backup_source_snapshots = () => list;
    });
    await folder("long");
    await shot("31-year");
    await btn(/^恢复 2025年12月21日 09:30 的备份$/).scrollIntoViewIfNeeded();
    await shot("32-year-choice");
    await set({ queue: ["D:/找回的图库"] });
    await click(/^恢复 2025年12月21日 09:30 的备份$/);
    await settle();
    assert.equal(
      (await calls()).find(([name]) => name === "restore_backup_source")[1].snapshotId,
      "20251221-093000-abcdef",
    );
    assert.equal(await p.getByText(/^恢复自 .*2025年12月21日 09:30 的备份$/).count(), 1);
    await open("single", 640, 480, true, false);
    await p.evaluate(async () => {
      const { replies } = await import("/design/prototype/main-window-material/backend.ts");
      const original = replies.restore_backup_source;
      replies.restore_backup_source = (args) => ({ ...original(args), snapshotId: "unmatched" });
    });
    await folder("single", into);
    await p.getByText("已恢复 1 个图库", { exact: true }).waitFor();
    assert.equal(await p.getByText(/^恢复自/).count(), 0);
    console.log("edge PASS", await p.evaluate(() => [...lab.missing]));
    await verify();
  }
}
module.exports = study;
if (require.main === module)
  (async () => {
    const dir = process.argv[2];
    assert(["before", "after"].includes(dir));
    const out = fs.mkdtempSync(path.resolve("ux-settings-" + dir + "-"));
    const { createServer } = await import("vite");
    const server = await createServer({
      configFile: path.resolve("design/prototype/main-window-material/vite.config.ts"),
      server: { host: "127.0.0.1", port: 16739, strictPort: true, open: false },
    });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ux-settings-profile-"));
    let ctx;
    try {
      await server.listen();
      ctx = await chromium.launchPersistentContext(profile, {
        headless: true,
        executablePath: require("node:child_process").execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
        deviceScaleFactor: 2,
        viewport: { width: 1280, height: 800 },
        locale: "zh-CN",
        timezoneId: "Asia/Shanghai",
        args: ["--disable-background-networking"],
      });
      console.log("Vite and driver PID", process.pid, "port", 16739);
      const p = ctx.pages()[0];
      await ctx.route("**/*", (r) =>
        r
          .request()
          .url()
          .startsWith(root + "/")
          ? r.continue()
          : r.abort(),
      );
      p.on("pageerror", (e) => console.log("PAGE", e.message.slice(0, 120)));
      p.on("console", (m) => {
        if (["warning", "error"].includes(m.type())) console.log(m.type(), m.text().split("\n")[0].slice(0, 110));
      });

      await study(p, dir, out);
      console.log("evidence", out);
    } finally {
      try {
        await ctx?.close();
      } finally {
        fs.rmSync(profile, { recursive: true, force: true });
        await server.close();
      }
    }
  })().catch((e) => {
    console.error(e.message.slice(0, 600));
    process.exitCode = 1;
  });
