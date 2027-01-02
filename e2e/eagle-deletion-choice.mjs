// #78 T14 / #93: real WebView2 import choices, deletion memory, recycle-bin recovery and retry.
// Run serially with other native tests. Use an isolated identifier and this script's own app-data/WebView dirs.
// node e2e/eagle-deletion-choice.mjs <kinshoko.exe> <msedgedriver.exe> [tauri-driver.exe]
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { createDriver } from "./lib/driver.mjs";
import { chunk } from "./lib/fixtures.mjs";

const [, , appArg, edgeArg, driverArg = "tauri-driver"] = process.argv;
if (!appArg || !edgeArg)
  throw new Error("node e2e/eagle-deletion-choice.mjs <kinshoko.exe> <msedgedriver.exe> [tauri-driver.exe]");
const work = mkdtempSync(join(tmpdir(), "kinshoko-spec78-t14-"));
const output = resolve(process.env.KINSHOKO_EAGLE_OUTPUT ?? "work/native/eagle-deletion-choice");
const application = join(work, "kinshoko-spec78-t14.exe");
const parent = join(work, "libraries");
const sourceParent = join(work, "selected-parent");
const source = join(sourceParent, "Eagle.library");
const item = join(source, "images", "ITEM000000000.info");
const original = join(item, "test.png");
for (const dir of [output, parent, item, join(work, "roaming"), join(work, "local")])
  mkdirSync(dir, { recursive: true });
copyFileSync(resolve(appArg), application);
// 例外（#521）：这张图的尺寸、颜色规则与 lib/fixtures.mjs 的 png 不同，合并会改变测试图的像素，所以留在本地。
function png(width, height, seed) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      pixels[at] = seed;
      pixels[at + 1] = (x * 7) % 256;
      pixels[at + 2] = (y * 9) % 256;
    }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const firstBytes = png(240, 180, 80);
const newBytes = png(310, 130, 180);
const metadata = {
  id: "ITEM000000000",
  name: "test",
  ext: "png",
  size: firstBytes.length,
  width: 240,
  height: 180,
  tags: ["Eagle 标签"],
  folders: [],
  annotation: "Eagle 原备注",
  url: "https://example.com/t14",
  isDeleted: false,
  btime: 1756571097667,
  comments: [],
};
const saveItem = () => writeFileSync(join(item, "metadata.json"), JSON.stringify(metadata));
writeFileSync(join(source, "metadata.json"), JSON.stringify({ folders: [], applicationVersion: "4.0.0" }));
writeFileSync(original, firstBytes);
saveItem();

const port = Number(process.env.KINSHOKO_WEBDRIVER_PORT ?? 4480);
const endpoint = `http://127.0.0.1:${port}`;
const elementKey = "element-6066-11e4-a52e-4f735466cecf";
const report = {
  stories: [38, 39, 40],
  ticket: 93,
  windows: release(),
  sourceRevision: process.env.KINSHOKO_SOURCE_REVISION ?? "uncommitted",
  identifier: "dev.kinshoko.spec78t14test",
  ports: [port, port + 1],
  checks: [],
};
function check(ok, label) {
  if (!ok) throw new Error(label);
  report.checks.push(label);
  console.log(`✓ ${label}`);
}
const { wd, until } = createDriver({ driverUrl: endpoint, timeout: 60000, legacyProtocol: true, every: 100 });
let base, driver, stopped;
const exec = (script, args = []) => wd("POST", `${base}/execute/sync`, { script, args });
async function invoke(command, args = {}) {
  const result = await wd("POST", `${base}/execute/async`, {
    script: `const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then(value => done({ok:true,value}), error => done({ok:false,error:typeof error==='string'?error:JSON.stringify(error)}));`,
    args: [command, args],
  });
  if (!result.ok) throw new Error(`${command}: ${result.error}`);
  return result.value;
}
const lib = (name, args = {}) => invoke(`plugin:library|${name}`, { libraryId, ...args });
let libraryId;
const find = async (xpath) => {
  const element = await wd("POST", `${base}/element`, { using: "xpath", value: xpath });
  return element[elementKey] ?? element.ELEMENT;
};
const clickXPath = async (xpath) => wd("POST", `${base}/element/${await find(xpath)}/click`, {});
const present = async (xpath) =>
  exec(
    "return !!document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;",
    [xpath],
  );
const clickXPathWhenReady = (label, xpath) =>
  until(label, async () => {
    await clickXPath(xpath);
    return true;
  });
const click = (text) => clickXPath(`//button[normalize-space()='${text}']`);
const screenshot = async (name) =>
  writeFileSync(join(output, `${name}.png`), Buffer.from(await wd("GET", `${base}/screenshot`), "base64"));
// 只看目标图库；卡片的 id 换成它在这个图库里的图 id。
const browse = async () => {
  const query = {
    scope: { kind: "library", libraryId, scope: { kind: "all" } },
    conditions: { conditions: [] },
    cursor: null,
    limit: 100,
    knownPlaceholders: [],
  };
  const page = await invoke("plugin:library|workspace_browse", {
    query,
    safeMode: await invoke("plugin:library|safe_mode"),
  });
  return {
    ...page,
    cards: page.cards.map((card) => ({
      ...card,
      id: card.sources.find((source) => source.libraryId === libraryId).imageId,
    })),
  };
};
const detail = (id) => lib("image", { imageId: id });
const sidebar = async () => lib("workspace_sidebar", { safeMode: await invoke("plugin:library|safe_mode") });
// 导入前的确认弹窗里“删过的图”那两个选项；弹窗关着时没有。
const choices = "[...document.querySelectorAll('[role=dialog] input[name=eagle-deleted-content]')]";
const policy = () => exec(`return ${choices}.length===2`);
const defaultChecked = () => exec(`return ${choices}.map(i=>i.checked)`);
const planDialog = "//*[@role='dialog' and @aria-labelledby=//*[normalize-space()='从 Eagle 导入']/@id]";
const allowThisImport = () => clickXPath(`${planDialog}//label[.//*[normalize-space()='这次也导入']]`);
const resultText = () => exec("return document.querySelector('section[aria-label=导入结果]')?.textContent || null");
const importTasks = () => invoke("plugin:library|import_tasks");
const TAG_STEP = "//*[@role='dialog' and @aria-labelledby=//*[normalize-space()='标签的外部对应']/@id]";
// 每次 Eagle 导入结束都会打开“标签的外部对应”，盖住主窗口；没有要确认的标签时按钮是“完成”。
async function closeTagStep() {
  const button = `${TAG_STEP}//button[normalize-space()='全部跳过' or normalize-space()='完成']`;
  await clickXPathWhenReady("tag step", button);
  await until("tag step closed", async () => !(await present(TAG_STEP)));
}
async function closeToasts() {
  await exec("document.querySelectorAll('.k-toast .k-toast-close').forEach(b=>b.click())");
  await until("toasts closed", () => exec("return !document.querySelector('.k-toast')"));
}
async function importMenuItem(name) {
  await clickXPathWhenReady("import button", "//button[@aria-label='导入' and not(@disabled)]");
  await clickXPathWhenReady("import menu", `//*[@role='menu']//*[@role='menuitem' and normalize-space()='${name}']`);
}
async function prepare(path = sourceParent) {
  if (await resultText()) await clickXPath("//button[@aria-label='关闭导入结果']");
  await until("previous result closed", async () => (await resultText()) === null);
  await exec("window.__KINSHOKO_TEST_PICKS__=[arguments[0]]", [path]);
  await importMenuItem("文件夹");
  await until("Eagle plan dialog", policy);
}
/** 开始导入，等这一次的任务收尾，返回结果卡上的文字。 */
async function finishImport() {
  const known = new Set((await importTasks()).map((task) => task.taskId));
  const before = await resultText();
  await clickXPathWhenReady("start import", `${planDialog}//button[normalize-space()='开始导入' and not(@disabled)]`);
  await until("import completed", async () => {
    const task = (await importTasks()).find((entry) => !known.has(entry.taskId));
    return task?.report && !task.finishing;
  });
  await closeTagStep();
  await closeToasts();
  // 没有要处理的图时只出轻提示，结果卡从菜单打开；从结果卡重导时它会自己换成新结果。
  const changed = async () => {
    const text = await resultText();
    return text !== before && text;
  };
  const shown = await until("import result", changed, 3000).catch(() => null);
  if (shown) return shown;
  await importMenuItem("导入任务");
  return until("import result", changed);
}
const toolbar = "//*[@role='toolbar' and @aria-label='已选参考图操作']";
/** 浮动操作条的按钮：窄窗口里只剩图标，按读屏名找；带快捷键时读屏名是“名称，快捷键”。 */
const selectionAction = (name) =>
  clickXPathWhenReady(
    name,
    `${toolbar}//button[normalize-space()='${name}' or @aria-label='${name}' or starts-with(@aria-label,'${name}，')]`,
  );
async function selectCard(id) {
  const card = await until("visible reference card", () => find(`//*[@data-id='${id}']`));
  if (
    (await exec("return document.querySelector('[data-id=\"'+arguments[0]+'\"]').getAttribute('aria-selected')", [
      id,
    ])) !== "true"
  ) {
    await wd("POST", `${base}/actions`, {
      actions: [{ type: "key", id: "keyboard", actions: [{ type: "keyDown", value: "\uE009" }] }],
    });
    try {
      await wd("POST", `${base}/element/${card}/click`, {});
    } finally {
      await wd("DELETE", `${base}/actions`);
    }
  }
  await until("reference selected", () => find(toolbar));
}
async function showAll() {
  await clickXPath("//nav[@aria-label='查找范围']//button[starts-with(@aria-label,'全部图片')]");
}
async function deleteViaUi(id) {
  await showAll();
  await selectCard(id);
  await selectionAction("移到回收站");
  await until("soft delete", async () => (await detail(id)).deletedAt !== null);
  // With one library the foot row “回收站（N 张）” opens that library's bin.
  await clickXPath("//nav[@aria-label='查找范围']//button[starts-with(@aria-label,'回收站（')]");
  await selectCard(id);
  await selectionAction("永久删除…");
  await clickXPathWhenReady(
    "delete confirmation",
    "//*[@role='alertdialog']//button[normalize-space()='永久删除 1 张' and not(@disabled)]",
  );
  await until("permanent delete", async () => (await sidebar()).trash === 0);
}
async function startSession() {
  driver = spawn(
    driverArg,
    ["--port", String(port), "--native-port", String(port + 1), "--native-driver", resolve(edgeArg)],
    {
      windowsHide: true,
      env: {
        ...process.env,
        APPDATA: join(work, "roaming"),
        LOCALAPPDATA: join(work, "local"),
        KINSHOKO_DATA_DIR: join(work, "app-data"),
        // 测试按中文界面写；没有这项时界面跟随系统，CI 的英文 Windows 上会是英文（#358）。
        KINSHOKO_INTERFACE_LANG: "zh-CN",
        KINSHOKO_SKIP_AUTOSTART: "1",
      },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  stopped = new Promise((done) => driver.once("exit", done));
  await until("driver ready", () => fetch(`${endpoint}/status`).then((response) => response.ok));
  const session = await wd("POST", "/session", {
    capabilities: {
      alwaysMatch: { "tauri:options": { application, webviewOptions: { userDataFolder: join(work, "webview") } } },
    },
  });
  base = `/session/${session.sessionId}`;
  report.runtime = {
    browserName: session.capabilities.browserName,
    browserVersion: session.capabilities.browserVersion,
    platformName: session.capabilities.platformName,
  };
}
async function stopSession() {
  if (base) {
    try {
      await wd("DELETE", base);
    } catch {}
    base = null;
  }
  if (driver) {
    spawnSync("taskkill", ["/PID", String(driver.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    driver.kill();
    await Promise.race([stopped, new Promise((done) => setTimeout(done, 3000))]);
    driver = null;
  }
}
try {
  await startSession();
  await click("打开已有的图库"); // 全新的安装先出新手教程的开场整页，让开它才到欢迎页
  await wd(
    "POST",
    `${base}/element/${await until("欢迎页", () => find("//button[@aria-labelledby='welcome-create']"))}/click`,
    {},
  ); // #172：欢迎页先选“新建图库”
  const name = await until("create library", () => find("//label[contains(.,'图库名称')]/input"));
  await wd("POST", `${base}/element/${name}/clear`, {});
  await wd("POST", `${base}/element/${name}/value`, { text: "Eagle 删除选择验证" });
  await exec("window.__KINSHOKO_TEST_PICKS__=[arguments[0]]", [parent]);
  await clickXPath("//button[@aria-label='选择存放位置' or @aria-label='更换存放位置']");
  await click("新建图库");
  const current = await until("target library open", () => invoke("plugin:library|current_library"));
  libraryId = current.id;
  check(true, "Created an isolated real target library through the production UI");
  report.dpr = await exec("return devicePixelRatio");
  report.diagnostics = await invoke("diagnostics_report");

  await prepare();
  check(
    JSON.stringify(await defaultChecked()) === "[true,false]",
    "Selected parent folder is recognized as Eagle and defaults to skipping deleted content",
  );
  const before = await sidebar();
  await screenshot("default-choice");
  await clickXPath(`${planDialog}//button[normalize-space()='取消']`);
  await until("plan dialog closed", async () => !(await policy()));
  check(
    (await browse()).total === 0 && (await sidebar()).folders.length === before.folders.length,
    "Cancelling before start leaves the target library unchanged",
  );
  await prepare();
  await finishImport();
  let cards = await browse();
  const first = cards.cards[0].id;
  check(cards.total === 1, "Default wizard imports new Eagle content");
  await deleteViaUi(first);
  await prepare();
  let text = await finishImport();
  check(
    text.includes("删过的图已跳过。") && (await browse()).total === 0,
    "Default reimport reports skipped permanently deleted content",
  );
  await screenshot("default-skip-report");

  await click("这次也导入…");
  await until("allow choice", policy);
  await allowThisImport();
  check(JSON.stringify(await defaultChecked()) === "[false,true]", "这次也导入 is chosen for this import only");
  await screenshot("allow-this-import");
  await finishImport();
  cards = await browse();
  const allowed = cards.cards[0].id;
  check(cards.total === 1 && allowed !== first, "Explicit allow-this-import recreates the same content");
  const folder = await lib("create_folder", { name: "本库整理", parent: null });
  await lib("edit", {
    ids: [allowed],
    edits: [
      { kind: "setNote", text: "人工备注" },
      { kind: "addToFolder", folderId: folder },
    ],
  });
  metadata.annotation = "Eagle 更新备注";
  saveItem();
  await prepare();
  check((await defaultChecked())[0], "A later import resets to the default deletion choice");
  text = await finishImport();
  const curated = await detail(allowed);
  check(
    text.includes("更新 1 张") &&
      curated.note.manual === "人工备注" &&
      curated.folders.some((entry) => entry.id === folder),
    "Normal reimport refreshes Eagle facts while preserving manual notes and folders",
  );

  await showAll();
  await selectCard(allowed);
  await selectionAction("移到回收站");
  await until("trash item", async () => (await detail(allowed)).deletedAt !== null);
  await prepare();
  text = await finishImport();
  check(
    text.includes("有图在回收站里，保持删除。") && (await detail(allowed)).deletedAt !== null,
    "Trash duplicates retain deletion and show a generic restore entry",
  );
  check(
    !text.includes("test") && !/回收站[^。]*\d/.test(text),
    "The duplicate notice exposes neither image names nor a duplicate count",
  );
  await screenshot("trash-duplicate");
  await click("去回收站");
  await selectCard(allowed);
  await selectionAction("恢复");
  await until("explicit restoration", async () => (await detail(allowed)).deletedAt === null);
  check(true, "The recycle-bin entry restores only after the user's Restore action");
  await deleteViaUi(allowed);
  await stopSession();
  await startSession();
  const reopened = await until("reopened target", () => invoke("plugin:library|current_library"));
  check(reopened.id === libraryId, "Restart reopens the same target library in the isolated data directory");
  await prepare();
  text = await finishImport();
  check(
    text.includes("删过的图已跳过。") && (await browse()).total === 0,
    "Deletion memory survives explicit allow, deletion again, and a real process restart",
  );

  writeFileSync(original, newBytes);
  metadata.size = newBytes.length;
  metadata.width = 310;
  metadata.height = 130;
  saveItem();
  await prepare();
  await finishImport();
  cards = await browse();
  const changed = cards.cards[0].id;
  const changedDetail = await detail(changed);
  check(
    cards.total === 1 && changedDetail.width === 310 && changedDetail.height === 130,
    "New bytes of the same Eagle item import as a new content version",
  );
  await deleteViaUi(changed);
  await prepare();
  await allowThisImport();
  rmSync(original);
  text = await finishImport();
  check(
    text.includes("未导入 1 张") && text.includes("重试失败") && (await browse()).total === 0,
    "An allowed import with a missing source reports a retryable read failure",
  );
  writeFileSync(original, newBytes);
  await clickXPath("//button[@aria-label='重试失败的 1 项']");
  await until("retry policy", policy);
  check(
    JSON.stringify(await defaultChecked()) === "[false,true]",
    "Failure retry retains this task's explicit allow choice and source",
  );
  await screenshot("retry-keeps-choice");
  await finishImport();
  check((await browse()).total === 1, "The repaired source retries successfully through the real wizard");
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = error.stack ?? String(error);
  if (base) {
    try {
      writeFileSync(join(output, "failure.html"), await wd("GET", `${base}/source`));
      await screenshot("failure");
    } catch {}
  }
  throw error;
} finally {
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
  await stopSession();
  const actual = realpathSync(work),
    tempRoot = realpathSync(tmpdir());
  if (dirname(actual) === tempRoot && basename(actual).startsWith("kinshoko-spec78-t14-"))
    rmSync(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
