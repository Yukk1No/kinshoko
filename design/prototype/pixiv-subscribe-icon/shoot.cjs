// 拍对比图：先开着 vite.config.ts 的服务器，再 node design/prototype/pixiv-subscribe-icon/shoot.cjs <输出目录> [只拍这几张，如 03]
// 界面都是真实指针悬停后拍的；一扇窗里只有一个指针，所以“指到”那一列逐行拍、再放回同一张。
const { join } = require("node:path");
const { chromium } = require("playwright");

const [out, ...only] = process.argv.slice(2);
const wanted = (number) => !only.length || only.includes(number);
const URL_BASE = "http://127.0.0.1:1433/design/prototype/pixiv-subscribe-icon/";
const NAMES = { a: "文字（V3）", b: "收件盘", c: "书架留位", d: "细圈加号" };
const NOTES = {
  a: "纸面按钮，直接写“订阅”",
  b: "同一块纸面按钮，收成 28 像素见方；图标同左侧“订阅”那一枚，加一个落进盘里的箭头",
  c: "不加底。已订阅卡片“图库”的书架，抽掉一本，空位写加号",
  d: "平时一圈细线；指到时填成墨色，展开写出“订阅”",
};
const BUTTON = ".pw-dir-foot > :is(.pw-dir-subscribe, .sub-tray, .sub-shelf, .sub-unfold)";
const uri = (png) => `data:image/png;base64,${png.toString("base64")}`;

(async () => {
  // 特写用 4 倍缩放，默认的贴图内存画不全整扇窗。
  const browser = await chromium.launch({ args: ["--force-gpu-mem-available-mb=4096"] });
  const open = async (query, width, height, scale = 2) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
    page.on("pageerror", (error) => console.log("page error:", error.message));
    await page.goto(`${URL_BASE}?${query}`);
    await page.locator(".pw-dir-card").first().waitFor({ timeout: 20000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll(".pw-dir-card img")].every((i) => i.complete && i.naturalWidth),
      null,
      { timeout: 60000 },
    );
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => !document.querySelector(".startup-splash"));
    await page.waitForTimeout(700);
    return page;
  };
  const card = (page, id) => page.locator(`[data-user-id="${id}"]`);
  const hover = async (page, id) => {
    await page.mouse.move(2, 2);
    await page.waitForTimeout(700);
    await card(page, id).locator(BUTTON).hover();
    // 等提示出来、图标的动作播完。
    await page.waitForTimeout(1600);
  };
  /** 版面借正式程序的字体与颜色：在样本页里换掉整个 body。 */
  const board = async (theme, width, html, file) => {
    const page = await open(`v=a&theme=${theme}`, width, 900);
    await page.evaluate((html) => {
      const style = document.createElement("style");
      style.textContent = `
        html, body { height: auto !important; overflow: visible !important; }
        body { margin: 0; background: var(--bg); color: var(--ink); font-size: 14px; line-height: 21px; user-select: none; }
        .bd { padding: 32px; } .bd h1 { margin: 0 0 4px; font-size: 22px; line-height: 30px; font-weight: 600; }
        .bd h2 { margin: 32px 0 12px; font-size: 16px; line-height: 24px; font-weight: 600; } .bd p { margin: 0; color: var(--ink-2); }
        .bd img { display: block; } .key { font-size: 26px; line-height: 32px; font-weight: 600; } .nm { font-weight: 600; }
        .sm { color: var(--ink-2); font-size: 13px; line-height: 19px; }
        .win { border-radius: 10px; box-shadow: 0 0 0 1px var(--line-2); overflow: hidden; }`;
      document.head.append(style);
      document.body.innerHTML = `<div class="bd">${html}</div>`;
    }, html);
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await page.locator(".bd").screenshot({ path: join(out, file), type: "jpeg", quality: 90 });
    await page.close();
  };

  const labels = ["a", "b", "c", "d"].map(
    (k) => `<div><span class="key">${k.toUpperCase()}</span>　<span class="nm">${NAMES[k]}</span></div>`,
  );

  // 01、02：四行四个方案，四列同样的四位画师。
  const sideBySide = async (theme, file, title) => {
    const page = await open(`compare&theme=${theme}`, 1280, 920);
    const base = uri(await page.screenshot());
    const layers = [];
    const rows = [];
    let columns;
    for (const line of [1, 2, 3, 4]) {
      const boxes = [];
      for (const column of [0, 1, 2, 3]) boxes.push(await card(page, `${line}000${column}`).boundingBox());
      columns = boxes;
      rows.push(boxes[0]);
      await hover(page, `${line}0002`);
      const b = boxes[2];
      const clip = { x: b.x - 4, y: b.y - 4, width: b.width + 8, height: b.height + 8 };
      layers.push(
        `<img src="${uri(await page.screenshot({ clip }))}" style="position:absolute;left:${clip.x}px;top:${clip.y}px;width:${clip.width}px">`,
      );
      // 提示伸到下一行的卡片上，单独拍下来放在最上面。
      const tip = page.locator(".k-tip");
      if (await tip.count()) {
        const t = await tip.boundingBox();
        layers.push(
          `<img src="${uri(await tip.screenshot())}" style="position:absolute;z-index:1;left:${t.x}px;top:${t.y}px;width:${t.width}px;border-radius:var(--r-s);box-shadow:var(--shadow-pop)">`,
        );
      }
    }
    await page.close();
    const heads = ["已订阅", "未订阅", "未订阅，指到按钮", "未订阅，名字很长"];
    await board(
      theme,
      1280 + 200 + 64,
      `<h1>“订阅”用文字还是图标：${title}</h1><p>每行一个方案。四位画师、作品、头像和已订阅的卡片都一样，只有未订阅卡片右边的按钮不同。</p>
      <div style="position:relative;margin:20px 0 0 200px;height:26px">${heads.map((h, i) => `<span class="nm" style="position:absolute;left:${columns[i].x + 4}px">${h}</span>`).join("")}</div>
      <div style="position:relative;margin-left:200px;width:1280px"><div class="win" style="position:relative"><img src="${base}" width="1280">${layers.join("")}</div>
      ${rows
        .map((b, i) => {
          const k = "abcd"[i];
          return `<div style="position:absolute;left:-200px;width:176px;top:${b.y + 8}px"><div class="key">${k.toUpperCase()}</div><div class="nm">${NAMES[k]}</div><div class="sm">${NOTES[k]}</div></div>`;
        })
        .join("")}</div>`,
      file,
    );
  };

  // 03：最小一档的窄卡、右下角特写、指到按钮。
  const closeUp = async () => {
    const narrow = {};
    const close = {};
    for (const k of ["a", "b", "c", "d"]) {
      const page = await open(`v=${k}&density=160`, 560, 560, 4);
      narrow[k] = uri(await page.screenshot({ clip: { x: 62, y: 60, width: 484, height: 402 } }));
      await page.close();
    }
    const page = await open("compare", 1280, 920, 4);
    const shots = async (key, column, hovered) => {
      for (const line of [1, 2, 3, 4]) {
        const id = `${line}000${column}`;
        if (hovered) await hover(page, id);
        const b = await card(page, id).boundingBox();
        const clip = { x: b.x + b.width - 150, y: b.y + b.height - 72, width: 158, height: 104 };
        (close[key] ??= []).push(uri(await page.screenshot({ clip })));
      }
      await page.mouse.move(2, 2);
      await page.waitForTimeout(700);
    };
    await shots("subscribed", 0, false);
    await shots("rest", 1, false);
    await shots("hover", 1, true);
    await page.close();
    const grid = (cells) =>
      `<div style="display:grid;grid-template-columns:repeat(4,316px);gap:20px">${cells.join("")}</div>`;
    const crops = (key) => grid(close[key].map((src) => `<img class="win" src="${src}" width="316">`));
    await board(
      "light",
      1324 + 64,
      `<h1>“订阅”用文字还是图标：窄卡与特写</h1>
    <h2>窄窗，画师大小调到最小</h2>
    <div style="display:grid;grid-template-columns:repeat(2,652px);gap:20px">${["a", "b", "c", "d"].map((k, i) => `<div>${labels[i]}<img class="win" style="margin-top:8px" src="${narrow[k]}" width="652"></div>`).join("")}</div>
    <h2>卡片右下角，放大一倍</h2>${grid(labels)}
    <p style="margin:12px 0 6px">已订阅</p>${crops("subscribed")}
    <p style="margin:16px 0 6px">未订阅</p>${crops("rest")}
    <p style="margin:16px 0 6px">未订阅，指到按钮</p>${crops("hover")}`,
      "03-narrow-and-closeup.jpg",
    );
  };

  // 04：同一整页换四种按钮，看整面墙的气氛。
  const wholePage = async () => {
    const walls = {};
    for (const k of ["a", "b", "c", "d"]) {
      const wall = await open(`v=${k}`, 1280, 900);
      walls[k] = uri(await wall.screenshot());
      await wall.close();
    }
    await board(
      "light",
      2020 + 64,
      `<h1>“订阅”用文字还是图标：整页</h1><div style="display:grid;grid-template-columns:repeat(2,1000px);gap:20px;margin-top:16px">${["a", "b", "c", "d"].map((k, i) => `<div>${labels[i]}<img class="win" style="margin-top:8px" src="${walls[k]}" width="1000"></div>`).join("")}</div>`,
      "04-whole-page-day.jpg",
    );
  };

  await Promise.all([
    wanted("01") && sideBySide("light", "01-side-by-side-day.jpg", "日间"),
    wanted("02") && sideBySide("dark", "02-side-by-side-night.jpg", "夜间"),
    wanted("03") && closeUp(),
    wanted("04") && wholePage(),
  ]);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
