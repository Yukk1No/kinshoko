// Shared by save-destination.mjs and save-destination-followup.mjs: fixture image, WebDriver client
// and the formal-UI steps. Both runs restart the app, so the UI steps read `app.session` on every call.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createDriver } from "./lib/driver.mjs";
import { chunk } from "./lib/fixtures.mjs";
import { createPicker, IMPORT_DIALOGS, importInto, UNASSIGNED } from "./lib/picker.mjs";

export function writeTestPng(imagePath) {
  const width = 160,
    height = 120;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const pixels = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const offset = y * (1 + width * 3) + 1 + x * 3;
      pixels[offset] = 70 + x;
      pixels[offset + 1] = 60 + y;
      pixels[offset + 2] = 140;
    }
  writeFileSync(
    imagePath,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(pixels)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
  return { width, height };
}

export function driverClient({ driverUrl, application, work }) {
  const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
  const { wd, until, delay } = createDriver({ driverUrl });
  const assertions = [];
  function assert(ok, label) {
    if (!ok) throw new Error(label);
    assertions.push(label);
    console.log(`PASS ${label}`);
  }
  class Session {
    static async start() {
      const result = await wd("POST", "/session", {
        capabilities: { alwaysMatch: { "tauri:options": { application } } },
      });
      const session = new Session(result.sessionId);
      await until("Tauri IPC ready", () => session.exec("return Boolean(window.__TAURI_INTERNALS__?.invoke);"));
      return session;
    }
    constructor(id) {
      this.base = `/session/${id}`;
    }
    exec(script, args = []) {
      return wd("POST", `${this.base}/execute/sync`, { script, args });
    }
    async invoke(command, args = {}) {
      const result = await wd("POST", `${this.base}/execute/async`, {
        script:
          "const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke('plugin:library|' + arguments[0], arguments[1]).then(value => done({ value }), error => done({ failure: typeof error === 'string' ? error : JSON.stringify(error) }));",
        args: [command, args],
      });
      if (result.failure) throw new Error(`${command}: ${result.failure}`);
      return result.value;
    }
    async desktop(command, args = {}) {
      const result = await wd("POST", `${this.base}/execute/async`, {
        script:
          "const done = arguments[arguments.length - 1]; window.__TAURI_INTERNALS__.invoke('plugin:desktop|' + arguments[0], arguments[1]).then(value => done({ value }), error => done({ failure: typeof error === 'string' ? error : JSON.stringify(error) }));",
        args: [command, args],
      });
      if (result.failure) throw new Error(`${command}: ${result.failure}`);
      return result.value;
    }
    async type(xpath, value) {
      const id = await this.find(xpath);
      await wd("POST", `${this.base}/element/${id}/clear`, {});
      return wd("POST", `${this.base}/element/${id}/value`, { text: value, value: [...value] });
    }
    async find(xpath) {
      return (await wd("POST", `${this.base}/element`, { using: "xpath", value: xpath }))[ELEMENT];
    }
    async click(xpath) {
      const end = Date.now() + 10000;
      for (;;) {
        try {
          const id = await this.find(xpath);
          return await wd("POST", `${this.base}/element/${id}/click`, {});
        } catch (error) {
          // These WebDriver errors mean the click did not run. Resolve the refreshed control once more.
          if (Date.now() >= end || !/stale element reference|no such element/.test(String(error))) throw error;
          await delay(150);
        }
      }
    }
    clickElement(element) {
      return wd("POST", `${this.base}/element/${element[ELEMENT]}/click`, {});
    }
    close() {
      return wd("DELETE", this.base);
    }
    async screenshot(name) {
      writeFileSync(join(work, name), Buffer.from(await wd("GET", `${this.base}/screenshot`), "base64"));
    }
  }
  return { ELEMENT, wd, delay, until, assertions, assert, Session };
}

export function importUi(app, { until }) {
  const query = {
    scope: { kind: "all" },
    conditions: { conditions: [] },
    cursor: null,
    limit: 100,
    knownPlaceholders: [],
  };
  const local = (libraryId, folderId = null) =>
    app.session.invoke("workspace_browse", {
      query: {
        ...query,
        scope: { kind: "library", libraryId, scope: folderId ? { kind: "folder", id: folderId } : { kind: "all" } },
      },
      safeMode: true,
    });
  const task = async (id) => (await app.session.invoke("import_tasks")).find((t) => t.taskId === id);
  const finish = (id) =>
    until(
      "real completed receipt " + id,
      async () => {
        const t = await task(id);
        return t?.report && !t.finishing ? t : null;
      },
      90000,
    );
  // 设计系统 v2: the 导入 menu picks first, then a dialog chooses 图库 and 文件夹 (named by their
  // visible labels); progress and results are bottom-right .k-task cards; the current library is the sidebar
  // title menu; the browse scope is the 查找范围 nav. Steps use roles and accessible names.
  const lit = (value) => (value.includes("'") ? `concat('${value.split("'").join(`',"'",'`)}')` : `'${value}'`);
  const dialogX = (name) =>
    `//*[@role='dialog' and (@aria-label=${lit(name)} or @aria-labelledby=//*[normalize-space()=${lit(name)}]/@id)]`;
  const PACKAGE_DIALOG = "导入参考组包",
    COLLECT_DIALOG = "收藏截图";
  const shown = (xpath) =>
    app.session.exec(
      "const n=document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;return !!n&&n.getClientRects().length>0&&!n.disabled;",
      [xpath],
    );
  const picker = createPicker({
    exec: (script, args) => app.session.exec(script, args),
    until,
    click: (element) => app.session.clickElement(element),
  });
  // The import dialog labels its library field 放到图库; the package and capture dialogs say 图库.
  const chooseIn = async (dialog, libraryId, folderId = null) => {
    await picker.choose(dialog, "图库", libraryId);
    await picker.choose(dialog, "文件夹", folderId ?? UNASSIGNED);
  };
  const pick = (value) => app.session.exec("window.__KINSHOKO_TEST_PICKS__=[arguments[0]];", [value]);
  const readyClick = async (xpath) => {
    await until("enabled " + xpath, () => shown(xpath));
    await app.session.click(xpath);
  };
  const importMenu = async (item) => {
    await readyClick("//button[@aria-label='导入']");
    await readyClick(`//*[@role='menu']//*[@role='menuitem' and ${item}]`);
  };
  // Picking comes first; the dialog then asks where to save. Resolves to the prefilled destination (ADR-0016).
  const opened = async (dialog) => ({
    libraryId: await picker.value(dialog, "放到图库", undefined, true),
    folderId: await picker.value(dialog, "文件夹", undefined, true),
  });
  const openImport = async (paths) => {
    await pick(paths);
    await importMenu("starts-with(normalize-space(),'图片')");
    return opened("导入图片");
  };
  /** 文件夹 opens the Eagle dialog by itself when the picked folder is an Eagle library. */
  const openFolderImport = async (path, dialog = "导入图片") => {
    await pick(path);
    await importMenu("normalize-space()='文件夹'");
    return opened(dialog);
  };
  /** The named Eagle entry: the first dialog lists found libraries, 手动选择… opens the plan for the picked one. */
  const openEagleImport = async (path) => {
    await pick(path);
    await importMenu("normalize-space()='从 Eagle 导入'");
    await readyClick(`${dialogX("从 Eagle 导入")}//button[normalize-space()='手动选择…']`);
    return opened("从 Eagle 导入");
  };
  async function startOpened(libraryId, folderId = null) {
    const previous = new Set((await app.session.invoke("import_tasks")).map((t) => t.taskId));
    await importInto(picker, libraryId, folderId);
    await readyClick(`(${IMPORT_DIALOGS.map(dialogX).join(" | ")})//button[normalize-space()='开始导入']`);
    const receipt = await until("new owned import", async () =>
      (await app.session.invoke("import_tasks")).find((t) => !previous.has(t.taskId)),
    );
    return receipt.taskId;
  }
  async function begin(paths, libraryId, folderId = null) {
    await openImport(paths);
    return startOpened(libraryId, folderId);
  }
  // A finished Eagle import opens 标签的外部对应 over the window; its footer button reads 全部跳过 or 完成.
  const finishEagleTags = async () => {
    const step = dialogX("标签的外部对应");
    await readyClick(`${step}//button[normalize-space()='全部跳过' or normalize-space()='完成']`);
    await until("Eagle tag step closed", async () => !(await exists(step)));
  };
  const exists = (xpath) =>
    app.session.exec(
      "return !!document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;",
      [xpath],
    );
  // While an import runs the import button is disabled by design; the next save target is chosen in another
  // save-destination dialog (导入参考组包), then that dialog is cancelled without saving anything.
  const chooseNextTarget = async (libraryId, folderId = null) => {
    await openPane("参考组");
    await readyClick("//button[normalize-space()='导入参考组包']");
    const dialog = dialogX(PACKAGE_DIALOG);
    await chooseIn(PACKAGE_DIALOG, libraryId, folderId);
    await readyClick(`${dialog}//button[normalize-space()='取消']`);
    await until("package dialog closed", async () => !(await shown(dialog)));
    await openPane("图片与文件夹");
  };
  const openPane = async (name) => {
    if (
      await app.session.exec(
        "return document.querySelector('nav[aria-label=主导航] button[aria-label=\"'+arguments[0]+'\"]')?.getAttribute('aria-expanded')!=='true';",
        [name],
      )
    )
      await readyClick(`//nav[@aria-label='主导航']//button[@aria-label=${lit(name)}]`);
    await until("pane open " + name, () =>
      app.session.exec(
        "return document.querySelector('nav[aria-label=主导航] button[aria-label=\"'+arguments[0]+'\"]')?.getAttribute('aria-expanded')==='true';",
        [name],
      ),
    );
  };
  // #113 (ADR-0008): no current-library control; the library shows as a connected sidebar group head “名称（N 张）”.
  const shownCurrentName = (name) =>
    app.session.exec(
      "return [...document.querySelectorAll('nav[aria-label=查找范围] [data-library-id] .lib-head-name')].some(b=>!b.disabled&&b.getAttribute('aria-label')?.startsWith(arguments[0]+'（')&&/（\\d+ 张）$/.test(b.getAttribute('aria-label')));",
      [name],
    );
  const browseAll = async () => {
    await openPane("图片与文件夹");
    const xpath = "//nav[@aria-label='查找范围']//button[starts-with(@aria-label,'全部图片')]";
    await readyClick(xpath);
    await until("all images scope", () =>
      app.session.exec(
        "const n=document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;return n?.getAttribute('aria-current')==='page';",
        [xpath],
      ),
    );
  };
  const runningCard = "//section[contains(@class,'k-task') and @aria-label='导入进度']";
  const createLibraryFromMenu = async (name, parent) => {
    await readyClick("//button[@aria-label='打开、新建或管理图库']");
    await readyClick("//*[@role='menu' and @aria-label='图库']//*[@role='menuitem' and normalize-space()='新建图库…']");
    await app.session.type("//label[contains(.,'图库名称')]/input", name);
    await pick(parent);
    await readyClick("//button[@aria-label='选择存放位置' or @aria-label='更换存放位置']");
    await readyClick("//button[normalize-space()='新建图库']");
  };
  return {
    query,
    local,
    task,
    finish,
    lit,
    dialogX,
    PACKAGE_DIALOG,
    COLLECT_DIALOG,
    shown,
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
  };
}
