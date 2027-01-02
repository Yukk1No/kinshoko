// #78 T10: explicit save destinations and real running-task ownership in the formal application.
// Setup uses public Tauri actions; curation uses the rendered explicit-source controls.
// Usage: node e2e/save-destination.mjs <owned kinshoko.exe> <matching msedgedriver.exe>
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { UNASSIGNED } from "./lib/picker.mjs";
import { driverClient, importUi, writeTestPng } from "./save-destination.helpers.mjs";

const [, , appArg, edgeArg] = process.argv;
if (!appArg || !edgeArg)
  throw new Error("Usage: node e2e/save-destination.mjs <owned kinshoko.exe> <msedgedriver.exe>");
const application = resolve(appArg);
const work = resolve("work", "e2e", `save-destination-${Date.now()}`);
mkdirSync(work, { recursive: true });
const libraries = join(work, "libraries");
mkdirSync(libraries);
const imagePath = join(work, "image.png");
const { width, height } = writeTestPng(imagePath);
const port = 4586;
const driverUrl = `http://127.0.0.1:${port}`;
const { delay, until, assertions, assert, Session } = driverClient({ driverUrl, application, work });

const appData = join(work, "app-data");
const scriptSource = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true }).stdout.trim();
const scriptSha256 = createHash("sha256")
  .update(readFileSync(new URL(import.meta.url)))
  .digest("hex");
const helperSha256 = createHash("sha256")
  .update(readFileSync(new URL("./save-destination.helpers.mjs", import.meta.url)))
  .digest("hex");
const binarySha256 = createHash("sha256").update(readFileSync(application)).digest("hex");
const manifestPath = resolve(process.argv[4] ?? "work/e2e/t10-build-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
if (manifest.binarySha256.toLowerCase() !== binarySha256) throw new Error("Binary does not match the build manifest");
const source = manifest.source;
const sourceTree = spawnSync("git", ["rev-parse", source + "^{tree}"], {
  encoding: "utf8",
  windowsHide: true,
}).stdout.trim();
const provenance = {
  scriptSource,
  scriptSha256,
  helperSha256,
  sourceTree,
  manifestPath,
  driverSha256: createHash("sha256")
    .update(readFileSync(resolve(edgeArg)))
    .digest("hex"),
};
const driver = spawn(
  "tauri-driver",
  ["--port", String(port), "--native-port", "4587", "--native-driver", resolve(edgeArg)],
  {
    env: {
      ...process.env,
      KINSHOKO_DATA_DIR: appData,
      // 测试按中文界面写；没有这项时界面跟随系统，CI 的英文 Windows 上会是英文（#358）。
      KINSHOKO_INTERFACE_LANG: "zh-CN",
      KINSHOKO_SKIP_AUTOSTART: "1",
      WEBVIEW2_USER_DATA_FOLDER: join(work, "webview"),
    },
    stdio: ["ignore", "inherit", "inherit"],
    windowsHide: true,
  },
);

let session, a, b, c, environment;
const receipts = [];
// The UI steps read the live session through this getter (stopApp sets it to null and restarts the app).
const {
  local,
  task,
  finish,
  dialogX,
  PACKAGE_DIALOG,
  COLLECT_DIALOG,
  chooseIn,
  pick,
  readyClick,
  openImport,
  openFolderImport,
  openEagleImport,
  finishEagleTags,
  startOpened,
  begin,
  exists,
  chooseNextTarget,
  openPane,
  shownCurrentName,
  browseAll,
  runningCard,
  createLibraryFromMenu,
} = importUi(
  {
    get session() {
      return session;
    },
  },
  { until },
);
// End only this run's own application processes: descendants of this run's tauri-driver PID.
function ownAppPids() {
  const r = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$all=Get-CimInstance Win32_Process;$set=@([int]$env:KINSHOKO_E2E_DRIVER);do{$n=$set.Count;$set=@($set+($all|Where-Object{$set -contains [int]$_.ParentProcessId}|ForEach-Object{[int]$_.ProcessId})|Select-Object -Unique)}while($set.Count -ne $n);$all|Where-Object{$set -contains [int]$_.ProcessId -and $_.ExecutablePath -eq $env:KINSHOKO_E2E_EXECUTABLE}|ForEach-Object{$_.ProcessId}",
    ],
    {
      env: { ...process.env, KINSHOKO_E2E_DRIVER: String(driver.pid), KINSHOKO_E2E_EXECUTABLE: application },
      encoding: "utf8",
      windowsHide: true,
    },
  );
  return r.stdout.split(/\s+/).filter(Boolean).map(Number);
}
// 例外（#521）：这里按进程号用 taskkill 结束，与 lib/driver.mjs 的 quitOwnApp 做法不同，所以留在本地。
function quitOwnApp() {
  for (const pid of ownAppPids())
    spawnSync("taskkill", ["/PID", String(pid), "/F"], { stdio: "ignore", windowsHide: true });
}

const running = (id) =>
  until("import is still running", async () => {
    const t = await task(id);
    if (t?.report) throw new Error("Fixture completed before running-state operation");
    return t?.progress.done > 0 && t.progress.done < t.progress.total ? t : null;
  });
const stopApp = async () => {
  if (session) await session.close().catch(() => {});
  session = null;
  quitOwnApp();
  await delay(800);
};
try {
  await until("driver", () => fetch(driverUrl + "/status").then((r) => r.ok));
  session = await Session.start();
  environment = await session.exec(
    "return {userAgent:navigator.userAgent,dpr:devicePixelRatio,width:innerWidth,height:innerHeight};",
  );
  a = await session.invoke("create_library", { parent: libraries, name: "浏览库 A" });
  b = await session.invoke("create_library", { parent: libraries, name: "保存库 B" });
  const aFolder = await session
    .invoke("create_folder", { libraryId: a.id, name: "A 独立目录", parent: null })
    .catch(async () => {
      await session.invoke("switch_library", { libraryId: a.id });
      return session.invoke("create_folder", { libraryId: a.id, name: "A 独立目录", parent: null });
    });
  await session.invoke("switch_library", { libraryId: b.id });
  const bFolder = await session.invoke("create_folder", { libraryId: b.id, name: "B 最终目录", parent: null });
  await session.invoke("switch_library", { libraryId: a.id });
  await session.exec("location.reload();");
  await until("formal current A", () => shownCurrentName("浏览库 A"));
  const prefilled = await openImport([imagePath]);
  assert(
    prefilled.libraryId === a.id && prefilled.folderId === UNASSIGNED,
    "global import is prefilled with the earliest usable library and its unassigned images (ADR-0016)",
  );
  const first = await startOpened(b.id, bFolder);
  const firstReceipt = await finish(first);
  receipts.push(firstReceipt);
  assert(
    firstReceipt.destination.libraryId === b.id && firstReceipt.destination.folderId === bFolder,
    "ordinary import receipt keeps the submitted library and folder",
  );
  assert(
    (await local(b.id, bFolder)).total === 1 && (await local(a.id)).total === 0,
    "ordinary file is committed into B folder while A remains empty",
  );
  assert(
    (await session.invoke("current_library")).id === a.id,
    "saving into B does not activate B or change browsing current A",
  );
  await session.screenshot("explicit-import-destination.png");
  const long = await begin(Array(2000).fill(imagePath), b.id, bFolder);
  const before = await running(long);
  receipts.push({ phase: "before-current-create-target-change", receipt: before });
  // The actual new-library page must preserve the running task while its current provider changes.
  await createLibraryFromMenu("新浏览库 C", libraries);
  c = await until("created current C", async () => {
    const value = await session.invoke("current_library");
    return value?.name === "新浏览库 C" ? value : null;
  });
  await until("formal current C", () => shownCurrentName("新浏览库 C"));
  await chooseNextTarget(a.id, aFolder);
  await browseAll();
  const during = await task(long);
  receipts.push({ phase: "after-current-create-target-change", receipt: during });
  assert(
    during.report === null && during.destination.libraryId === b.id && during.destination.folderId === bFolder,
    "changing current by creating C and selecting save A while running keeps B task ownership",
  );
  assert(
    await until("visible running card", () =>
      session.exec(
        "const card=document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;return !!card&&card.getClientRects().length>0&&[...card.querySelectorAll('.k-notice-line')].some(n=>n.textContent.includes('放到 保存库 B / B 最终目录'));",
        [runningCard],
      ),
    ),
    "formal progress visibly reports original B position after selecting A",
  );
  assert(
    !during.finishing &&
      !(await session.exec(
        "return [...document.querySelectorAll('.k-task')].some(card=>card.textContent.includes('已导入，正在把标签信息存进图库'));",
      )),
    "running task does not claim content completion before its actual report",
  );
  assert(
    await session.invoke("cancel_import", { libraryId: a.id, taskId: long }).then(
      () => false,
      () => true,
    ),
    "wrong-owner cancellation is rejected during the real task",
  );
  await session.screenshot("running-owner-after-current-and-target-change.png");
  const completed = await finish(long);
  receipts.push(completed);
  assert(
    !completed.report.cancelled && completed.report.items.length === 2000,
    "B task completes all 2000 entries after current/create/target changes",
  );
  assert(
    (await local(a.id)).total === 0 && (await local(c.id)).total === 0 && (await local(b.id, bFolder)).total === 1,
    "completed content stays in B rather than new current or newly selected A",
  );
  // Remove a real target folder while the selected task is visibly running.
  await session.invoke("switch_library", { libraryId: b.id });
  const vanished = await session.invoke("create_folder", { libraryId: b.id, name: "运行中失效目录", parent: null });
  await session.invoke("switch_library", { libraryId: c.id });
  const failing = await begin(Array(1200).fill(imagePath), b.id, vanished);
  const deletionPhase = await running(failing);
  const deletion = spawnSync(
    "python",
    [
      "-c",
      "import sqlite3,sys,json; c=sqlite3.connect(sys.argv[1],timeout=10); c.execute('DELETE FROM folder_member WHERE folder_id=?',(sys.argv[2],)); c.execute('DELETE FROM folder_decision WHERE folder_id=?',(sys.argv[2],)); c.execute('DELETE FROM folder WHERE id=?',(sys.argv[2],)); c.commit(); print(json.dumps({'externalFolderRemoved':sys.argv[2]}))",
      join(b.root, "library.sqlite"),
      vanished,
    ],
    { windowsHide: true, encoding: "utf8" },
  );
  if (deletion.status !== 0) throw new Error(deletion.stderr);
  await chooseNextTarget(a.id, aFolder);
  const failed = await finish(failing);
  receipts.push({
    phase: "external-folder-loss-while-running",
    before: deletionPhase,
    operation: JSON.parse(deletion.stdout),
    after: failed,
  });
  const successful = failed.report.items.filter((item) =>
    ["imported", "merged", "refreshed", "newVersion"].includes(item.outcome.kind),
  );
  const rejected = failed.report.items.filter((item) => item.outcome.kind === "readFailed");
  assert(
    successful.length > 0 && rejected.length > 0 && failed.report.items.length === 1200,
    "running target loss reports completed and failed items instead of a whole-batch success",
  );
  assert(
    // The reason is an error code; the lost folder shows up either while preparing or while writing the item.
    rejected.every(
      ({ outcome: { reason } }) =>
        ["importTargetUnavailable", "importWriteFailed"].includes(reason.code) &&
        reason.cause?.code === "unknownFolder",
    ),
    "remaining failures name the actual unavailable destination",
  );
  assert(
    (await local(a.id)).total === 0 && (await local(c.id)).total === 0,
    "failed target does not fall back into the newly chosen or current library",
  );
  await session.screenshot("actual-partial-import-result.png");
  // Explicit UI cancellation follows its original owner after the next target changes.
  const cancelledTask = await begin(Array(1200).fill(imagePath), b.id, bFolder);
  const cancelBefore = await running(cancelledTask);
  await chooseNextTarget(a.id, aFolder);
  await readyClick(`${runningCard}//button[@aria-label='取消导入']`);
  const cancelled = await finish(cancelledTask);
  receipts.push({ phase: "owner-cancel-after-target-change", before: cancelBefore, after: cancelled });
  assert(
    cancelled.report.cancelled && cancelled.destination.libraryId === b.id,
    "formal cancel applies to original B even when the next target is A",
  );
  assert((await local(a.id)).total === 0, "cancelled B work never writes into the next A target");
  // An ordinary folder goes through the same dialog and is not mistaken for Eagle.
  const plainFolder = join(work, "plain-folder");
  mkdirSync(plainFolder);
  writeFileSync(join(plainFolder, "plain.png"), readFileSync(imagePath));
  await openFolderImport(plainFolder);
  const folderReceipt = await finish(await startOpened(b.id, bFolder));
  receipts.push(folderReceipt);
  assert(
    !folderReceipt.report.fromEagle &&
      folderReceipt.report.items.length === 1 &&
      folderReceipt.report.items[0].outcome.kind !== "readFailed" &&
      folderReceipt.destination.folderId === bFolder,
    "ordinary folder import uses the chosen final folder",
  );
  // Eagle uses the same destination and retains its provider folders.
  const eagleRoot = join(work, "eagle.library");
  mkdirSync(join(eagleRoot, "images", "ITEM1.info"), { recursive: true });
  writeFileSync(join(eagleRoot, "images", "ITEM1.info", "eagle.png"), readFileSync(imagePath));
  writeFileSync(
    join(eagleRoot, "images", "ITEM1.info", "metadata.json"),
    JSON.stringify({
      id: "ITEM1",
      name: "eagle",
      ext: "png",
      width,
      height,
      size: readFileSync(imagePath).length,
      tags: ["T10 Eagle"],
      folders: ["SOURCE"],
      annotation: "原 Eagle 来源",
      url: "https://example.com/t10",
      isDeleted: false,
      btime: 1,
      mtime: 2,
      modificationTime: 3,
    }),
  );
  writeFileSync(
    join(eagleRoot, "metadata.json"),
    JSON.stringify({ applicationVersion: "4.0.0", folders: [{ id: "SOURCE", name: "Eagle 原目录", children: [] }] }),
  );
  // 文件夹 recognises an Eagle library by itself; 从 Eagle 导入 is the named entry. Both ask for the same destination.
  for (const [entry, open] of [
    ["the folder entry that detects Eagle", () => openFolderImport(eagleRoot, "从 Eagle 导入")],
    ["the named Eagle entry", () => openEagleImport(eagleRoot)],
  ]) {
    await open();
    const eagleReceipt = await finish(await startOpened(b.id, bFolder));
    receipts.push(eagleReceipt);
    assert(
      eagleReceipt.report.fromEagle &&
        eagleReceipt.report.items[0].outcome.kind !== "readFailed" &&
        eagleReceipt.destination.folderId === bFolder,
      `${entry} uses the chosen final folder`,
    );
    await finishEagleTags();
  }
  const bCard = (await local(b.id, bFolder)).cards[0];
  const target = { libraryId: b.id, imageId: bCard.imageId, contentId: bCard.id };
  // 参考组是桌面上的参考组（#588）：换到空桌、钉上这张图，再起名。
  await session.desktop("new_reference_desk");
  await session.desktop("pin_reference", {
    libraryId: target.libraryId,
    imageId: target.imageId,
    crop: null,
    shown: { x: 0, y: 0, width: 200, height: 200 },
  });
  let onDesk = null;
  await until("pinned image makes the desk a group", async () => {
    onDesk = (await session.desktop("desk_reference_groups")).onDesk;
    return Boolean(onDesk);
  });
  const sourceGroup = await session.desktop("rename_reference_group", { groupId: onDesk, name: "T10 原来源包" });
  const packagePath = join(work, "source.kinshoko-group");
  await session.desktop("export_reference_group_package", { groupId: sourceGroup.id, path: packagePath });
  await openPane("参考组");
  await readyClick("//button[normalize-space()='导入参考组包']");
  const packageDialog = dialogX(PACKAGE_DIALOG);
  await chooseIn(PACKAGE_DIALOG, a.id, aFolder);
  await pick(packagePath);
  await readyClick(`${packageDialog}//button[normalize-space()='选择参考组包并导入']`);
  await until("package saved to A", async () => (await local(a.id, aFolder)).total === 1);
  assert((await session.invoke("current_library")).id === c.id, "formal package import into A keeps current C");
  await session.screenshot("package-explicit-destination.png");
  // The real clipboard entry creates capture history. Collection then uses the shared dialog.
  const copied = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-STA",
      "-Command",
      "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $t10Image=[System.Drawing.Image]::FromFile($env:KINSHOKO_T10_CLIPBOARD); [System.Windows.Forms.Clipboard]::SetImage($t10Image); $t10Image.Dispose()",
    ],
    { env: { ...process.env, KINSHOKO_T10_CLIPBOARD: imagePath }, windowsHide: true, encoding: "utf8" },
  );
  if (copied.status !== 0) throw new Error(copied.stderr);
  await session.desktop("pin_clipboard");
  // The native capture pin (ADR 0013) is not a WebView window; WebDriver clicks go into the page and are not blocked by it.
  const capture = (await session.desktop("capture_history"))[0];
  await openPane("截图");
  // 卡片底条的“收藏”是直存；要选位置走右键菜单的“收藏到…”。
  await until("capture card", () =>
    session.exec("return !!document.querySelector('.capture-tile[data-id=\"'+arguments[0]+'\"]');", [capture.id]),
  );
  await session.exec(
    "const el = document.querySelector('.capture-tile[data-id=\"'+arguments[0]+'\"] .capture-tile-open'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); return true;",
    [capture.id],
  );
  await readyClick("//*[@role='menuitem' and starts-with(normalize-space(), '收藏到…')]");
  // The 收藏截图 save-target dialog: one dialog, two choices (图库, 文件夹).
  const collectDialog = dialogX(COLLECT_DIALOG);
  await chooseIn(COLLECT_DIALOG, b.id, bFolder);
  await session.screenshot("capture-save-target-dialog.png");
  await readyClick(`${collectDialog}//button[normalize-space()='收藏']`);
  await until("collect dialog closed", async () => !(await exists(collectDialog)));
  const collected = await until("actual collected capture", async () => {
    const entry = (await session.desktop("capture_history")).find((e) => e.id === capture.id);
    return entry?.collected.find((c) => c.libraryId === b.id);
  });
  const captureSha = createHash("sha256")
    .update(readFileSync(join(appData, "captures", capture.id + ".png")))
    .digest("hex");
  assert(
    (await local(b.id, bFolder)).cards.some((card) => card.id === captureSha && card.imageId === collected.imageId),
    "screenshot collection preserves the capture bytes in the chosen B folder",
  );
  await session.screenshot("capture-explicit-destination.png");
  writeFileSync(
    join(work, "result.json"),
    JSON.stringify(
      {
        status: "passed",
        source,
        binarySha256,
        application,
        environment,
        provenance,
        a,
        b,
        c,
        receipts,
        assertions,
        finishedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log(`Evidence: ${work}`);
} catch (error) {
  console.error(error);
  if (session) {
    await session.screenshot("failure.png").catch(() => {});
    await session
      .exec("return document.documentElement.outerHTML;")
      .then((html) => writeFileSync(join(work, "failure.html"), html))
      .catch(() => {});
  }
  writeFileSync(
    join(work, "result.json"),
    JSON.stringify(
      {
        status: "failed",
        source,
        binarySha256,
        application,
        environment,
        provenance,
        a,
        b,
        c,
        receipts,
        assertions,
        error: String(error),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
} finally {
  await stopApp();
  if (driver.pid)
    spawnSync("taskkill", ["/PID", String(driver.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
}
