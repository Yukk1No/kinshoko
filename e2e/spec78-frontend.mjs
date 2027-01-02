// #79 / #78 stories 1–4: real formal-app import, folders/search, single-click, return and reflow.
// 钉图是原生窗口（ADR 0013），不是网页：这里只核对钉住的张数，Esc 关闭活动钉图没有测，报告里写“未测”。
// 用法：node e2e/spec78-frontend.mjs <kinshoko.exe> <msedgedriver.exe> [tauri-driver.exe]
// 本地并行测试宜以独立 identifier 构建；默认使用 4467 / 4468，不占用 #44 的端口。
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { copyStandaloneRuntime } from "./native-standalone-guard.mjs";
import { png } from "./spec78-frontend.helpers.mjs";
import { folderSearchRoundTrip, nativePins, writePrototypeInput } from "./spec78-frontend.steps.mjs";
import { createDriver } from "./lib/driver.mjs";
import { createPicker, importInto } from "./lib/picker.mjs";

const [, , appArg, edgeArg, driverArg = "tauri-driver"] = process.argv;
if (!appArg || !edgeArg)
  throw new Error("用法：node e2e/spec78-frontend.mjs <kinshoko.exe> <msedgedriver.exe> [tauri-driver.exe]");
const work = process.env.KINSHOKO_STANDALONE_WORK
  ? resolve(process.env.KINSHOKO_STANDALONE_WORK)
  : mkdtempSync(join(tmpdir(), "kinshoko-spec78-t01-"));
mkdirSync(work, { recursive: true });
const application = copyStandaloneRuntime(appArg, work, "kinshoko-spec78-t01.exe");
const parent = join(work, "libraries");
const source = join(work, "参考");
const output = resolve(process.env.KINSHOKO_VIEWER_OUTPUT ?? "docs/implementation/evidence/spec78-t01");
for (const dir of [parent, source, output, join(work, "roaming"), join(work, "local")])
  mkdirSync(dir, { recursive: true });

for (let i = 0; i < 40; i++)
  writeFileSync(join(source, `${String(i).padStart(2, "0")}.png`), png(100, 100, [80 + i * 3, 150, 180]));
writeFileSync(
  join(source, "大图.png"),
  png(2400, 1600, (x, y) =>
    x % 120 === 0 || y % 120 === 0 ? [32, 32, 32] : [Math.round((x / 2400) * 255), Math.round((y / 1600) * 255), 120],
  ),
);

writeFileSync(
  join(source, "超长竖图.png"),
  png(100, 600, (x, y) => (x < 4 || x > 95 || y < 4 || y > 595 ? [230, 80, 90] : [80, 130, 220])),
);
writeFileSync(
  join(source, "超宽横图.png"),
  png(600, 100, (x, y) => (x < 4 || x > 595 || y < 4 || y > 95 ? [230, 80, 90] : [80, 210, 130])),
);
const PORT = Number(process.env.KINSHOKO_WEBDRIVER_PORT ?? 4467);
const DRIVER = `http://127.0.0.1:${PORT}`;
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
const { wd, until } = createDriver({ driverUrl: DRIVER, timeout: 70000, legacyProtocol: true, every: 100 });
function check(ok, label) {
  if (!ok) throw new Error(label);
  console.log(`✓ ${label}`);
}
const driver = spawn(
  driverArg,
  ["--port", String(PORT), "--native-port", String(PORT + 1), "--native-driver", resolve(edgeArg)],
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
const stopped = new Promise((resolve) => driver.once("exit", resolve));
let base;
const exec = (script, args = []) => wd("POST", `${base}/execute/sync`, { script, args });
const invoke = async (command, args = {}) => {
  const result = await wd("POST", `${base}/execute/async`, {
    script:
      "const done=arguments[arguments.length-1]; window.__TAURI_INTERNALS__.invoke(arguments[0],arguments[1]).then(value=>done({value}),error=>done({failure:JSON.stringify(error)}));",
    args: [command, args],
  });
  if (result.failure) throw new Error(`${command}: ${result.failure}`);
  return result.value;
};
const library = (command, args) => invoke(`plugin:library|${command}`, args);
const picker = createPicker({
  exec,
  until,
  click: (element) => wd("POST", `${base}/element/${element[ELEMENT] ?? element.ELEMENT}/click`, {}),
});
const find = async (xpath) => {
  const element = await wd("POST", `${base}/element`, { using: "xpath", value: xpath });
  return element[ELEMENT] ?? element.ELEMENT;
};
// #98: viewer dock buttons have no visible text; match the accessible name ("名称" or "名称，快捷键").
const click = async (text) =>
  wd(
    "POST",
    `${base}/element/${await find(`//button[normalize-space()='${text}' or @aria-label='${text}' or starts-with(@aria-label,'${text}，')]`)}/click`,
    {},
  );
const key = async (value) =>
  wd("POST", base + "/actions", {
    actions: [
      {
        type: "key",
        id: "keyboard",
        actions: [
          { type: "keyDown", value },
          { type: "keyUp", value },
        ],
      },
    ],
  });
const image = () =>
  exec(`const i = document.querySelector('.viewer-stage img'); if (!i || !i.complete || !i.naturalWidth || getComputedStyle(i).visibility !== 'visible') return null;
  const r = i.getBoundingClientRect(); return { src: i.src, w: i.naturalWidth, h: i.naturalHeight, physicalW: r.width * devicePixelRatio, physicalH: r.height * devicePixelRatio, physicalLeft: r.left * devicePixelRatio, physicalTop: r.top * devicePixelRatio, interpolation: getComputedStyle(i).imageRendering, dpr: devicePixelRatio };`);

try {
  await until("WebDriver 就绪", () => fetch(`${DRIVER}/status`).then((r) => r.ok));
  const forcedDpr = process.env.KINSHOKO_VIEWER_DPR;
  const additionalBrowserArguments = forcedDpr ? [`force-device-scale-factor=${Number(forcedDpr)}`] : [];
  const session = await wd("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        "tauri:options": {
          application,
          webviewOptions: { userDataFolder: join(work, "webview"), additionalBrowserArguments },
        },
      },
    },
  });
  base = `/session/${session.sessionId}`;
  await wd(
    "POST",
    `${base}/element/${await until("欢迎页", () => find("//button[@aria-labelledby='welcome-create']"))}/click`,
    {},
  ); // #172：欢迎页先选“新建图库”
  const name = await until("建库引导", () => find("//label[contains(., '图库名称')]/input"));
  await wd("POST", `${base}/element/${name}/clear`, {});
  await wd("POST", `${base}/element/${name}/value`, { text: "增量 T01 对照" });
  await exec("window.__KINSHOKO_TEST_PICKS__ = [arguments[0]]", [parent]);
  await wd(
    "POST",
    `${base}/element/${await find("//button[@aria-label='选择存放位置' or @aria-label='更换存放位置']")}/click`,
    {},
  );
  await click("新建图库");
  // #113: no current library in the UI (ADR-0008); the new library shows up as a sidebar group head “名称（N 张）”.
  await until("打开图库", () =>
    find(
      "//nav[@aria-label='查找范围']//*[@data-library-id]//button[contains(@class,'lib-head-name') and starts-with(@aria-label,'增量 T01 对照（') and not(@disabled)]",
    ),
  );
  check(true, "在独立数据目录建立测试资料库");
  await exec("window.__KINSHOKO_TEST_PICKS__ = [arguments[0]]", [source]);
  // 设计系统 v2: 导入 is one button; the folder entry is in its menu, then a dialog chooses the library.
  await click("导入");
  await wd(
    "POST",
    base +
      "/element/" +
      (await until("文件夹菜单项", () => find("//*[@role='menuitem' and normalize-space()='文件夹']"))) +
      "/click",
    {},
  );
  // 只有一个图库：导入弹窗已预填它的“未归类”（ADR-0016），确认后不用再选。
  const current = (await library("current_library")).id;
  const prefilled = await importInto(picker, current);
  check(prefilled === current, "导入弹窗预填刚建的图库");
  await until("开始导入可用", () =>
    exec(
      "return [...document.querySelectorAll('.k-import-dialog button')].some(b=>b.textContent.trim()==='开始导入'&&!b.disabled)",
    ),
  );
  await click("开始导入");
  await until("导入完成", () =>
    exec(
      "return [...document.querySelectorAll('.k-toast')].some(t=>t.querySelector('.k-toast-title')?.textContent==='导入完成'&&t.querySelector('.k-notice-stats')?.textContent.includes('新增 43'));",
    ),
  );
  check(true, "导入 43 张测试参考图，未下载打标模型");
  // 导入结束是一条轻提示（#388），没有回执卡可关；收起提示，免得盖住右下角。
  await exec("document.querySelectorAll('.k-toast .k-toast-close').forEach(b=>b.click())");
  await until("提示已收起", () => exec("return !document.querySelector('.k-toast')"));
  const viewport = await exec(
    "return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,userAgent:navigator.userAgent}",
  );
  await until("缩略图解码", () =>
    exec("return [...document.querySelectorAll('.card img')].every(i=>i.complete && i.naturalWidth>0)"),
  );
  writeFileSync(join(output, "formal-wall.png"), Buffer.from(await wd("GET", base + "/screenshot"), "base64"));
  check(
    await exec(
      "return !!document.querySelector('nav[aria-label=主导航]') && !!document.querySelector('nav[aria-label=查找范围]') && !!document.querySelector('.k-groups-btn[aria-label=标签分组]')",
    ),
    "图标栏、查找范围侧栏和标签分组按钮在同一工作区",
  );
  check(
    await exec(
      "return [...document.querySelectorAll('.card img')].every(i=>getComputedStyle(i).objectFit==='contain')",
    ),
    "图片墙完整构图显示，超长图整体缩小而不裁切",
  );
  const browseMetrics = await exec(
    "const c=document.querySelector('.card');const w=document.querySelector('.wall');return {cardRadius:getComputedStyle(c).borderRadius,radiusToken:getComputedStyle(document.documentElement).getPropertyValue('--r-s').trim(),wallTop:w.getBoundingClientRect().top,cardTop:c.getBoundingClientRect().top,cardWidth:parseFloat(c.style.width),count:w.dataset.total,density:document.querySelector('.density input').value}",
  );
  check(
    browseMetrics.cardRadius === browseMetrics.radiusToken &&
      browseMetrics.count === "43" &&
      browseMetrics.density === "240",
    "图片卡片用小圆角 --r-s，张数与图片大小滑块正确",
  );
  // 平时收成圆钮：先点开，滑条才能点。
  const densityKnob = await find("//button[contains(@class,'k-density-knob')]");
  await wd("POST", base + "/element/" + densityKnob + "/click", {});
  await new Promise((r) => setTimeout(r, 600));
  const densityInput = await find("//input[@type='range']");
  await wd("POST", base + "/element/" + densityInput + "/click", {});
  await key("\uE010");
  await new Promise((r) => setTimeout(r, 300));
  const larger = await until("真实滑块放大卡片", () =>
    exec(
      "const c=document.querySelector('.card');const d=document.querySelector('.density input');return d.value==='420'&&parseFloat(c.style.width)>arguments[0]?parseFloat(c.style.width):null",
      [browseMetrics.cardWidth],
    ),
  );
  await key("\uE011");
  for (let i = 0; i < 10; i++) await key("\uE014");
  await new Promise((r) => setTimeout(r, 300));
  await until("恢复认可默认图片大小", () =>
    exec(
      "return document.querySelector('.density input').value==='240'&&Math.abs(parseFloat(document.querySelector('.card').style.width)-arguments[0])<.01",
      [browseMetrics.cardWidth],
    ),
  );
  check(true, "真实键盘操作滑块改变图片墙密度，再恢复 240px 默认大小");
  const densityCheck = {
    initial: 240,
    larger: 420,
    restored: 240,
    initialWidth: browseMetrics.cardWidth,
    largerWidth: larger,
  };
  const manifest = await writePrototypeInput(
    { wd, base, exec, find, until, check, key, click, image, ELEMENT },
    { work, source, output },
  );

  await folderSearchRoundTrip({ wd, base, exec, find, until, check, key, click, image, ELEMENT });
  const card = await until("大图卡片", () =>
    exec(
      "const found=[...document.querySelectorAll('.card')].find(c=>Math.abs(c.offsetHeight/c.offsetWidth-2/3)<.02); if(!found){const w=document.querySelector('.wall');w.scrollTop+=300;w.dispatchEvent(new Event('scroll'));} return found",
    ),
  );
  // 单击只选中并聚焦卡片，Enter 打开查看器（#146）。
  await wd("POST", base + "/element/" + (card[ELEMENT] ?? card.ELEMENT) + "/click", {});
  await key("\uE007");
  const fitted = await until("真实单击选中后 Enter 打开查看器", image);
  check(
    fitted.w < 2400 && Math.abs(fitted.physicalW - fitted.w) < 0.01 && Math.abs(fitted.physicalH - fitted.h) < 0.01,
    "适应窗口按设备像素 1:1 显示派生图",
  );
  await click("原始像素");
  const original = await until("原图解码", image);
  if (forcedDpr) check(Math.abs(original.dpr - Number(forcedDpr)) < 0.001, "WebView2 使用请求的测试 DPR");
  check(
    original.w === 2400 &&
      original.h === 1600 &&
      Math.abs(original.physicalW - 2400) < 0.01 &&
      Math.abs(original.physicalH - 1600) < 0.01,
    "原图像素在真实 WebView2 中对齐（DPR " + original.dpr + "）",
  );
  check(
    Math.abs(original.physicalLeft - Math.round(original.physicalLeft)) < 0.01 &&
      Math.abs(original.physicalTop - Math.round(original.physicalTop)) < 0.01,
    "图片起点落在完整设备像素上",
  );
  for (let i = 0; i < 4; i++)
    await wd("POST", `${base}/element/${await find("//button[@aria-label='放大']")}/click`, {});
  const enlarged = await until("放大", image);
  check(enlarged.w === 2400 && enlarged.interpolation === "pixelated", "超过 200% 仍用原图并按像素放大");
  await click("适应窗口");
  await until("派生图", image);
  const fonts = await wd("POST", `${base}/execute/async`, {
    script: `const done = arguments[arguments.length - 1]; Promise.all([document.fonts.load('400 14px "Kinshoko Inter"', 'Kinshoko'), document.fonts.load('500 14px "Kinshoko Inter"', 'Library'), document.fonts.load('600 14px "Kinshoko Inter"', 'Reference'), document.fonts.load('400 14px "Kinshoko Han"', '参考图')]).then(v => done(v.every(f => f.length > 0 && f.every(x => x.status === 'loaded'))));`,
    args: [],
  });
  check(fonts, "全部随软件分发的字体离线加载成功");
  const fitAfterFonts = await until("字体加载后派生图稳定", image);
  check(
    Math.abs(fitAfterFonts.physicalLeft - Math.round(fitAfterFonts.physicalLeft)) < 0.01 &&
      Math.abs(fitAfterFonts.physicalTop - Math.round(fitAfterFonts.physicalTop)) < 0.01,
    "字体加载后的派生图起点对齐设备像素",
  );
  const screenshot = await wd("GET", `${base}/screenshot`);
  writeFileSync(join(output, "formal-viewer.png"), Buffer.from(screenshot, "base64"));
  await click("返回图片墙");
  check(
    await exec("return document.activeElement?.dataset.id === arguments[0].dataset.id", [card]),
    "返回后焦点交还刚才查看的卡片",
  );

  const anchor =
    await exec(`const wall = document.querySelector('.wall'); wall.scrollTop = 720; wall.dispatchEvent(new Event('scroll'));
    const top = wall.getBoundingClientRect().top; const cards = [...wall.querySelectorAll('.card')].map(c => ({ id: c.dataset.id, r: c.getBoundingClientRect() })).filter(c => c.r.bottom > top + 8 && c.r.top < top + wall.clientHeight).sort((a,b) => a.r.top - b.r.top || a.r.left - b.r.left);
    return { id: cards[0].id, offset: cards[0].r.top - top };`);
  const reading =
    await exec(`const wall = document.querySelector('.wall'); const top = wall.getBoundingClientRect().top;
    const card = [...wall.querySelectorAll('.card')].find(c => { const r = c.getBoundingClientRect(); return r.top >= top && r.bottom <= top + wall.clientHeight; });
    card.focus({preventScroll:true}); return { id: card.dataset.id, top: wall.scrollTop };`);
  await key("\uE007"); // Enter
  await until("键盘打开查看器", image);
  await key("\uE00C"); // Escape
  await until("键盘返回图片墙", () => exec("return !document.querySelector('.viewer')"));
  check(
    await exec(
      "return document.activeElement?.dataset.id === arguments[0].id && Math.abs(document.querySelector('.wall').scrollTop - arguments[0].top) < .1",
      [reading],
    ),
    "滚动后用回车查看，Esc 返回同一位置和焦点",
  );
  const anchorOffset = () =>
    exec(
      `const c = document.querySelector('[data-id="' + arguments[0] + '"]'); const wall = document.querySelector('.wall'); if (!c || c.getAnimations().some(a => a.playState === 'running')) return null; return c.getBoundingClientRect().top - wall.getBoundingClientRect().top;`,
      [anchor.id],
    );
  const anchorStable = async () => {
    const moving = await exec(
      "return document.querySelector('.sidebar-slot').getAnimations().some(a => a.playState === 'running')",
    );
    const offset = await anchorOffset();
    return !moving && offset !== null && Math.abs(offset - anchor.offset) < 1;
  };
  await exec(
    `window.__T01_REFLOW__=[]; document.querySelector('button[aria-label="收起侧栏"]').addEventListener('click',()=>{const end=performance.now()+500; const frame=()=>{const w=document.querySelector('.wall');const c=document.querySelector('.card');window.__T01_REFLOW__.push({width:w.clientWidth,card:parseFloat(c.style.width)});if(performance.now()<end)requestAnimationFrame(frame)};requestAnimationFrame(frame)},{once:true});`,
  );
  await wd("POST", base + "/element/" + (await find("//button[@aria-label='收起侧栏']")) + "/click", {});
  await until("收起侧栏锚点稳定", anchorStable);
  writeFileSync(join(output, "formal-collapsed.png"), Buffer.from(await wd("GET", base + "/screenshot"), "base64"));
  await wd("POST", base + "/element/" + (await find("//button[@aria-label='展开侧栏']")) + "/click", {});
  await until("展开侧栏锚点稳定", anchorStable);
  const reflow = await exec("return window.__T01_REFLOW__");
  check(new Set(reflow.map((f) => f.card.toFixed(2))).size > 2, "侧栏动画中连续更新卡片布局，而非只在结束时跳变");
  check(true, "侧栏往返重排保持同一张图的偏移");
  const resizeViewports = [];
  await wd("POST", `${base}/window/rect`, { width: 1050, height: 800 });
  resizeViewports.push(await exec("return {width:innerWidth,height:innerHeight}"));
  await until("窗口变窄锚点稳定", anchorStable);
  await wd("POST", `${base}/window/rect`, { width: 1280, height: 800 });
  resizeViewports.push(await exec("return {width:innerWidth,height:innerHeight}"));
  await until("窗口变宽锚点稳定", anchorStable);
  check(true, "原生窗口宽度往返保持同一张图的偏移");
  const pins = await nativePins({ wd, base, exec, invoke, until, check, key, click, image });
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  writeFileSync(
    join(output, "report.json"),
    JSON.stringify(
      {
        status: "passed",
        humanAcceptance: "unverified",
        sourceCommit,
        viewport,
        browseMetrics,
        densityCheck,
        fitted,
        original,
        enlarged,
        fonts,
        fitAfterFonts,
        anchor,
        reading,
        reflow,
        resizeViewports,
        pins,
        pinEscape: "未测",
        samples: manifest.length,
      },
      null,
      2,
    ),
  );
  console.log("T01 正式程序端到端检查通过");
} catch (error) {
  if (base) {
    const state = await exec("return { url: location.href, html: document.body.innerHTML }").catch(() => null);
    writeFileSync(join(output, "failure.json"), JSON.stringify({ message: error.message, state }, null, 2));
    const screenshot = await wd("GET", `${base}/screenshot`).catch(() => null);
    if (screenshot) writeFileSync(join(output, "failure.png"), Buffer.from(screenshot, "base64"));
  }
  throw error;
} finally {
  if (base) await wd("DELETE", base).catch(() => {});
  driver.kill(); // tauri-driver 的 Windows Job 只结束本次测试的子进程。
  await Promise.race([stopped, new Promise((r) => setTimeout(r, 5000))]);
  if (!process.env.KINSHOKO_STANDALONE_WORK) {
    const target = resolve(work);
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("kinshoko-spec78-t01-"))
      throw new Error("拒绝清理非测试临时目录");
    rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}
