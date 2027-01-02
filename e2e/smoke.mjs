// Tauri WebDriver 冒烟测试（#44）：建库 → 导入文件夹 → 浏览 → 关闭后重开。
//
// 用法：node e2e/smoke.mjs <kinshoko.exe> [msedgedriver.exe] [tauri-driver.exe]
// 需要 PATH 中有 tauri-driver（cargo install tauri-driver --locked），以及与 WebView2 版本一致的
// msedgedriver。直接说 W3C WebDriver 协议，不引入 WebdriverIO 等依赖。
// 原生文件对话框无法由 WebDriver 操作，测试把要“选中”的路径放进 window.__KINSHOKO_TEST_PICKS__。

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { deflateSync } from "node:zlib";
import { diagnosticsLayout, diagnosticsLayoutCases } from "./lib/diagnostics-layout.mjs";
import { createDriver } from "./lib/driver.mjs";
import { chunk } from "./lib/fixtures.mjs";
import { viewerNavigation } from "./lib/viewer-navigation.mjs";

const [, , appArg, edgeDriverArg] = process.argv;
if (!appArg) {
  console.error("用法：node e2e/smoke.mjs <kinshoko.exe> [msedgedriver.exe] [tauri-driver.exe]");
  process.exit(2);
}
const application = resolve(appArg);
const port = Number(process.env.KINSHOKO_SMOKE_PORT ?? 4444);
if (!Number.isInteger(port) || port < 1024 || port > 65534) throw new Error("冒烟端口无效");
const DRIVER = `http://127.0.0.1:${port}`;

// ---------- 样本 ----------

/** 单色 RGB PNG。例外：与 lib/fixtures.mjs 的 png 签名与输出都不同（只有这里和 viewer 系列用单色），留在本地。 */
// 例外（#521）：这张图的尺寸、颜色规则与 lib/fixtures.mjs 的 png 不同，合并会改变测试图的像素，所以留在本地。
function png(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(w).fill([r, g, b]).flat())]);
  const raw = Buffer.concat(Array(h).fill(row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const evidenceRoot = resolve(process.env.KINSHOKO_SMOKE_WORK_ROOT ?? tmpdir());
mkdirSync(evidenceRoot, { recursive: true });
const work = mkdtempSync(join(evidenceRoot, "kinshoko-smoke-"));
const dataDir = join(work, "app-data");
const libraryParent = join(work, "libraries");
const source = join(work, "参考");
mkdirSync(libraryParent, { recursive: true });
console.log(`冒烟证据：${work}`);
const result = {
  source: process.env.GITHUB_SHA ?? process.env.KINSHOKO_SMOKE_SOURCE ?? null,
  application,
  binarySha256: createHash("sha256").update(readFileSync(application)).digest("hex"),
  harnessSha256: createHash("sha256")
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest("hex"),
  startedAt: new Date().toISOString(),
  assertions: [],
};
mkdirSync(join(source, "人物"), { recursive: true });
writeFileSync(join(source, "横图.png"), png(300, 150, [200, 80, 80]));
// 竖图取 1:2：图片墙把高宽比超过 2.6 的长图整体缩小（src/wall/Wall.tsx 的 CAP_RATIO），
// 这里只验证按原比例显示。
writeFileSync(join(source, "人物", "竖图.png"), png(100, 200, [80, 160, 200]));
writeFileSync(join(source, "人物", "方图.png"), png(200, 200, [90, 200, 120]));
writeFileSync(join(source, "说明.txt"), "不是图片");

// ---------- WebDriver ----------

const { wd, until } = createDriver({ driverUrl: DRIVER, every: 200 });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// W3C WebDriver 规定的元素引用键（§12.1 web element identifier）。
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

class Session {
  static async start() {
    try {
      const value = await wd("POST", "/session", {
        capabilities: { alwaysMatch: { "tauri:options": { application } } },
      });
      return new Session(value.sessionId);
    } catch (e) {
      reportProcesses();
      throw e;
    }
  }
  constructor(id) {
    this.base = `/session/${id}`;
  }
  exec(script, args = []) {
    return wd("POST", `${this.base}/execute/sync`, { script, args });
  }
  async find(xpath) {
    const v = await wd("POST", `${this.base}/element`, { using: "xpath", value: xpath });
    // 找到了却取不出引用时直接报错，不当作“还没出现”一直等到超时。
    if (!v?.[ELEMENT]) throw new Error(`元素引用格式不对：${JSON.stringify(v)}`);
    return v[ELEMENT];
  }
  waitFor(what, xpath, timeout) {
    return until(what, () => this.find(xpath), timeout);
  }
  click(el) {
    return wd("POST", `${this.base}/element/${el}/click`, {});
  }
  async type(el, text) {
    await wd("POST", `${this.base}/element/${el}/clear`, {});
    await wd("POST", `${this.base}/element/${el}/value`, { text });
  }
  pick(value) {
    return this.exec("window.__KINSHOKO_TEST_PICKS__ = [arguments[0]];", [value]);
  }
  /**
   * 侧栏里已连接的这个图库（方案 D，#113）：图库分组带 data-library-id，名称按钮的无障碍名称为
   * “名称（N 张）”；未连接时为“名称（未连接）”，不算。界面上不再有“当前图库”（ADR-0008）。
   */
  currentLibrary(name) {
    return this.exec(
      `
      const group = [...document.querySelectorAll('nav[aria-label="查找范围"] [data-library-id]')]
        .find((node) => node.querySelector('.lib-head-name .sidebar-label')?.textContent.trim() === arguments[0]);
      const head = group?.querySelector('.lib-head-name');
      return group && head && !head.disabled && /（\\d+ 张）$/.test(head.getAttribute('aria-label') ?? '')
        ? { id: group.dataset.libraryId, name: arguments[0] } : null;`,
      [name],
    );
  }
  /** 图片墙上已挂载的卡片 id，以及缩略图是否都已解码。 */
  wall() {
    return this.exec(`
      const cards = [...document.querySelectorAll('.card[data-id]')];
      return {
        ids: cards.map((c) => c.dataset.id),
        ratios: cards.map((c) => c.offsetHeight / c.offsetWidth),
        loaded: cards.every((c) => { const i = c.querySelector('img'); return i.complete && i.naturalWidth > 0; }),
      };`);
  }
  close() {
    return wd("DELETE", this.base);
  }
}

/**
 * 建会话失败时打印被测应用与它的 WebView2 进程，供 CI 日志判断：
 * “DevToolsActivePort file doesn't exist” 说明应用活着但没有可调试的 WebView——
 * 是主线程卡住（Responding=False）、没建出窗口，还是 WebView2 没带上 msedgedriver 的参数。
 */
function reportProcesses() {
  const script = `
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    Get-Process -Name '${basename(application, ".exe")}' -ErrorAction SilentlyContinue |
      ForEach-Object { "应用 pid=$($_.Id) responding=$($_.Responding) window='$($_.MainWindowTitle)'" }
    Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
      Where-Object { $_.CommandLine -match 'webview-exe-name=${basename(application)}' -and $_.CommandLine -notmatch '--type=' } |
      ForEach-Object { "WebView2 pid=$($_.ProcessId) parent=$($_.ParentProcessId) $($_.CommandLine)" }`;
  const out = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
  });
  console.error(`建会话失败时的进程：\n${(out.stdout || "").trim() || "（没有被测应用或它的 WebView2 进程）"}`);
}

/** Force this exact test executable to exit; this is a restart check, not normal tray Quit. */
async function quitApp() {
  const script = `
    $own = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:KINSHOKO_SMOKE_EXE })
    $own | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $own.ProcessId | ConvertTo-Json -Compress`;
  const stopped = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, KINSHOKO_SMOKE_EXE: application },
    windowsHide: true,
    encoding: "utf8",
  });
  if (stopped.status !== 0) throw new Error(`无法核对测试程序：${stopped.stderr}`);
  await until("应用进程退出", () => {
    const out = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:KINSHOKO_SMOKE_EXE }).Count",
      ],
      {
        env: { ...process.env, KINSHOKO_SMOKE_EXE: application },
        windowsHide: true,
        encoding: "utf8",
      },
    );
    if (out.status !== 0) throw new Error(out.stderr);
    return out.stdout.trim() === "0";
  });
}

const button = (name) => `//button[normalize-space()='${name}']`;

function assert(ok, message) {
  if (!ok) throw new Error(`断言失败：${message}`);
  result.assertions.push(message);
  console.log(`✓ ${message}`);
}

const driverArgs = [
  "--port",
  String(port),
  "--native-port",
  String(port + 1),
  ...(edgeDriverArg ? ["--native-driver", resolve(edgeDriverArg)] : []),
];
const driver = spawn(process.argv[4] ?? "tauri-driver", driverArgs, {
  env: {
    ...process.env,
    KINSHOKO_DATA_DIR: dataDir,
    // 测试按中文界面写；没有这项时界面跟随系统，CI 的英文 Windows 上会是英文（#358）。
    KINSHOKO_INTERFACE_LANG: "zh-CN",
    KINSHOKO_SKIP_AUTOSTART: "1",
    WEBVIEW2_USER_DATA_FOLDER: join(work, "webview"),
  },
  windowsHide: true,
  stdio: ["ignore", "inherit", "inherit"],
});

let session;
try {
  await until("tauri-driver 就绪", () => fetch(`${DRIVER}/status`).then((r) => r.ok));

  // 建库
  session = await Session.start();
  // 全新的安装先出新手教程的开场整页，盖住欢迎页；从“打开已有的图库”让开，才好指定图库放在哪里。
  await session.click(await session.waitFor("教程开场", button("打开已有的图库")));
  await session.waitFor("欢迎页", "//button[@aria-labelledby='welcome-create']");
  await session.click(await session.find("//button[@aria-labelledby='welcome-create']")); // #172：欢迎页先选“新建图库”
  await session.waitFor("建库引导", button("新建图库"));
  await session.type(await session.find("//label[contains(., '图库名称')]/input"), "冒烟测试库");
  await session.pick(libraryParent);
  await session.click(await session.find("//button[@aria-label='选择存放位置' or @aria-label='更换存放位置']"));
  // 位置一栏预览新文件夹的完整路径：所选位置\图库名称（#172）。
  await session.waitFor(
    "显示所选位置",
    `//*[contains(@class,'create-library-path-text') and starts-with(normalize-space(), '${libraryParent}')]`,
  );
  await session.click(await session.find(button("新建图库")));
  const created = await until("打开新资料库", () => session.currentLibrary("冒烟测试库"));
  result.library = created;
  assert(true, "新建图库并打开");

  // 导入文件夹（含子文件夹）。设计系统 v2：导入是顶栏的一个按钮，文件夹在它的菜单里；选好文件夹后
  // 在导入对话框里选保存位置。保存位置的两个选择按可见标签命名（放到图库、文件夹）。
  await session.pick(source);
  await session.click(await session.find("//button[@aria-label='导入']"));
  await session.click(await session.waitFor("文件夹菜单项", "//*[@role='menuitem' and normalize-space()='文件夹']"));
  // 保存位置是选择浮层（src/ui/PickerField.tsx）：点开“放到图库”，等新建的图库可选后点它；文件夹默认“未归类”。
  const target = "//*[contains(@class,'k-import-dialog')]//*[@role='combobox' and @aria-label='放到图库']";
  await session.click(await session.waitFor("保存目标选择", target));
  await session.click(
    await session.waitFor(
      "保存目标资料库已加载",
      `//*[contains(@class,'k-picker')]//*[@role='option' and @data-value='${created.id}' and not(@aria-disabled)]`,
    ),
  );
  await until("保存目标已选好", () =>
    session.exec(
      "return document.evaluate(arguments[0], document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue?.dataset.value === arguments[1];",
      [target, created.id],
    ),
  );
  await until("开始导入可用", () =>
    session.exec(
      "return [...document.querySelectorAll('.k-import-dialog button')].some(b=>b.textContent.trim()==='开始导入'&&!b.disabled)",
    ),
  );
  await session.click(await session.find(button("开始导入")));
  await until(
    "导入完成",
    () =>
      session.exec(
        "return [...document.querySelectorAll('.k-toast')].some(t=>t.querySelector('.k-toast-title')?.textContent==='导入完成'&&t.querySelector('.k-toast-stats')?.textContent.includes('新增 3'));",
      ),
    60000,
  );
  // 结束是一条轻提示（#388）；有未导入的文件时它的“查看”打开结果回执。
  await session.click(await session.find("//*[contains(@class,'k-toast')]//button[normalize-space()='查看']"));
  await session.click(
    await session.find(
      "//section[@aria-label='导入结果']//button[@aria-expanded='false' and starts-with(normalize-space(), '未导入')]",
    ),
  );
  await session.find(`//section[@aria-label='导入结果']//li[contains(., '说明.txt') and contains(., '不支持的格式')]`);
  assert(true, "导入 3 张图，不支持的文件逐个列出");

  // 浏览
  const before = await until("缩略图显示", async () => {
    const w = await session.wall();
    return w.ids.length === 3 && w.loaded ? w : null;
  });
  const sorted = [...before.ratios].sort((a, b) => a - b);
  assert(
    [0.5, 1, 2].every((r, i) => Math.abs(sorted[i] - r) < 0.05),
    `瀑布流按原比例显示（${sorted.map((r) => r.toFixed(2)).join("、")}）`,
  );

  // 关闭后重开。应用常驻托盘（#61），关掉窗口进程仍在，单实例插件会把新启动交给它；
  // 所以只结束精确测试 exe，检查进程重启后的恢复；不声称正常托盘退出通过。
  await session.close();
  session = null;
  await quitApp();
  session = await Session.start();
  const reopened = await until("重开后打开上次的资料库", () => session.currentLibrary("冒烟测试库"));
  assert(reopened.id === created.id, "重开后仍使用同一资料库身份");
  const after = await until("重开后的缩略图", async () => {
    const w = await session.wall();
    return w.ids.length === 3 && w.loaded ? w : null;
  });
  assert(JSON.stringify(after.ids) === JSON.stringify(before.ids), "重开后资料库与图片墙原样恢复");

  // 固定一个较矮的窗口，让 200% 时的分页溢出不依赖 CI 显示器或订阅入口是否显示。
  await wd("POST", `${session.base}/window/rect`, { width: 1100, height: 700 });
  await session.click(await session.waitFor("设置入口", "//button[@aria-label='设置']"));
  const scale = "//*[@role='combobox' and @aria-label='界面缩放']";
  const initialDpr = await session.exec("return window.devicePixelRatio;");
  await session.click(await session.waitFor("界面缩放", scale));
  await session.click(await session.waitFor("200% 档位", "//*[@role='option' and normalize-space()='200%']"));
  await until("200% 界面缩放已生效", () =>
    session.exec("return window.devicePixelRatio >= arguments[0] * 1.99;", [initialDpr]),
  );

  const tabList = '[role="tablist"][aria-label="设置分页"]';
  const { x, y, scrollTop } = await session.exec(
    `const list = document.querySelector(arguments[0]);
     const { left, top, width, height } = list.getBoundingClientRect();
     return { x: Math.round(left + width / 2), y: Math.round(top + Math.min(17, height / 2)), scrollTop: list.scrollTop };`,
    [tabList],
  );
  await wd("POST", `${session.base}/actions`, {
    actions: [
      {
        type: "wheel",
        id: "settings-wheel",
        actions: [{ type: "scroll", origin: "viewport", x, y, deltaX: 0, deltaY: 500, duration: 0 }],
      },
    ],
  });
  // WebDriver 点元素时会自动滚到它；先命中测试，确认是滚轮让诊断露出来。
  await until(
    "200% 时滚动设置分页后可点击诊断",
    () =>
      session.exec(
        `const list = document.querySelector(arguments[0]);
         if (!list || list.scrollTop <= arguments[1]) return false;
         const tab = [...list.querySelectorAll('[role="tab"]')]
           .find((item) => item.textContent.trim() === '诊断');
         if (!tab) return false;
         const { left, width, bottom } = tab.getBoundingClientRect();
         return tab.contains(document.elementFromPoint(left + width / 2, bottom - 2));`,
        [tabList, scrollTop],
      ),
    5000,
  );
  await session.click(await session.find("//*[@role='tab' and normalize-space()='诊断']"));
  await session.waitFor("诊断页已打开", "//*[@role='tabpanel' and not(@hidden)]//h3[normalize-space()='诊断']");
  assert(true, "200% 时可滚动设置分页并打开诊断");

  await until("WebView2 版本", () =>
    session.exec("return /^WebView2 \\d/.test(document.querySelector('.runtime-details .k-list-meta')?.textContent);"),
  );
  const layout = await session.exec(`return (${diagnosticsLayout})();`);
  assert(
    isDeepStrictEqual(layout, diagnosticsLayoutCases),
    `诊断版本与状态按宽度并排或换行：${JSON.stringify(layout)}`,
  );

  await viewerNavigation({ session, wd, until, assert, elementKey: ELEMENT });
  await session.close();
  session = null;
  result.status = "passed";
  console.log("冒烟测试通过");
} catch (e) {
  result.status = "failed";
  result.error = String(e);
  if (session) {
    await session
      .exec("return document.documentElement.outerHTML")
      .then((html) => writeFileSync(join(work, "failure.html"), html))
      .catch(() => {});
    await wd("GET", `${session.base}/screenshot`)
      .then((data) => writeFileSync(join(work, "failure.png"), Buffer.from(data, "base64")))
      .catch(() => {});
  }
  console.error(e);
  process.exitCode = 1;
} finally {
  if (session) await session.close().catch(() => {});
  await quitApp().catch(() => {});
  driver.kill();
  result.completedAt = new Date().toISOString();
  writeFileSync(join(work, "result.json"), JSON.stringify(result, null, 2));
}
