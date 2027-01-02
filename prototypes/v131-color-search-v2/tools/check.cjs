// 真的去点去拖：预告的张数和点下去是不是一样，复制会不会误改查找，Esc 退到哪一步。node tools/check.cjs
const { chromium } = require("playwright");
const path = require("node:path");
const url = `file://${path.join(__dirname, "..", "index.html")}?embed&`;
const enc = (q) => encodeURI(q).replaceAll("+", "%2B").replaceAll("#", "%23");
(async () => {
  const browser = await chromium.launch();
  let bad = 0;
  const ok = (name, pass, got = "") => { if (!pass) bad++; console.log(`${pass ? "过" : "没过"}　${name}${pass ? "" : `　${got}`}`); };
  const open = async (query, size = { width: 1440, height: 900 }) => {
    const page = await browser.newPage({ viewport: size });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => ok(`页面没有报错 ${query}`, false, e.message));
    await page.addInitScript(() => { window.wrote = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.wrote.push(t); } } }); });
    await page.goto(url + enc(query));
    await page.waitForSelector("html[data-ready]");
    return page;
  };
  const wrote = (p) => p.evaluate(() => window.wrote.join());
  const S = (p) => p.evaluate(() => { const { st, pool, results } = window.App; return { colors: st.colors.map((c) => `${c.any ? "+" : ""}${c.hex}`), tol: st.tol, scope: st.scope, view: !!st.view, drop: !!st.view?.drop, at: !!st.view?.at, panel: st.panel, zoom: st.view?.zoom, count: results().length, cards: document.querySelectorAll(".wall-area [data-id]").length }; });
  const num = (t, re) => +(re.exec(t.replace(/\s+/g, "")) ?? [])[1];

  const jobs = {
    async 常用色() {
      const p = await open("scope=all&colors=");
      for (const name of ["灰粉", "樱粉"]) {
        const b = p.locator(".preset", { hasText: name }).first();
        await b.hover();
        const say = await p.locator(".ruler-tip").innerText();
        const before = (await S(p)).colors.length;
        const want = before ? num(say, /剩(\d+)张/) : num(say, /(\d+)张/);
        await b.click();
        const s = await S(p);
        ok(`指着${name}预告的张数，点了就是这么多`, s.count === want && s.count > 0, `${say} / ${s.count}`);
      }
      ok("连着点两种，默认都要有", (await S(p)).colors.every((c) => c[0] !== "+"));
      await p.locator(".preset", { hasText: "灰粉" }).first().click();
      ok("再点一次常用色就去掉", (await S(p)).colors.length === 1);
      await p.close();
    },
    async 尺上落点() {
      const p = await open("scope=all&colors=");
      const lane = await p.locator(".hue .muted").boundingBox();
      ok("灰调那一带至少 40 像素高", lane.height >= 40, lane.height);
      for (const [x, sel] of [[0.12, ".muted"], [0.62, ".vivid"], [0.9, ".muted"]]) {
        const r = await p.locator(`.hue ${sel}`).boundingBox();
        await p.mouse.move(r.x + r.width * x, r.y + r.height * 0.45, { steps: 3 });
        const say = await p.locator(".ruler-tip").innerText();
        await p.mouse.down(); await p.mouse.up();
        const s = await S(p);
        const n = s.colors.length > 1 ? (/没有图/.test(say.split("加上")[1] ?? "") ? 0 : num(say, /剩(\d+)张/)) : num(say, /(\d+)张/);
        ok(`尺上 ${x} 处：预告等于结果`, s.count === n, `${say} / ${s.count}`);
      }
      await p.close();
    },
    async 托盘() {
      const p = await open("scope=all&colors=蓝,天蓝&cur=1");
      const a = await S(p);
      ok("两种相近的蓝都留着，都要有", a.colors.length === 2 && a.colors.every((c) => c[0] !== "+"));
      ok("尺上没有连线", (await p.locator(".hue .frame").count()) === 2 && (await p.getByText("任一").count()) === 0);
      await p.locator(".tray-take").first().click();
      await p.locator(".preset", { hasText: "樱粉" }).first().click();
      const b = await S(p);
      ok("放入任选其一只动这一种", b.colors.filter((c) => c[0] === "+").length === 1, b.colors.join());
      await p.close();
    },
    async 换档() {
      await Promise.all(["灰粉", "天蓝", "墨黑", "纸白"].map(async (color) => {
        const p = await open(`scope=all&colors=${color}`);
        const grip = color === "墨黑" ? ".grip.is-l" : ".grip.is-r";
        const wide = async () => (await p.locator(".frame").first().boundingBox());
        await p.locator(".tol-seg .k-seg-item", { hasText: "很接近" }).click();
        const n0 = (await S(p)).count; const w0 = await wide();
        const g = await p.locator(grip).last().boundingBox();
        const dir = color === "墨黑" ? -1 : 1;
        await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
        await p.mouse.down();
        await p.mouse.move(g.x + g.width / 2 + dir * 500, g.y + g.height / 2, { steps: 12 });
        await p.mouse.up();
        const s = await S(p); const w1 = await wide();
        ok(`${color}：拖宽框边，按钮跳到同色系`, s.tol === 2 && (await p.locator(".tol-seg .k-seg-item[data-checked]").innerText()).includes("同色系"), s.tol);
        ok(`${color}：框变大，张数变多`, w1.width * w1.height > w0.width * w0.height && s.count > n0, `${n0} → ${s.count}`);
        await p.close();
      }));
    },
    async 色卡() {
      const p = await open("scope=all&colors=&sel=night-window");
      await p.locator(".stroke-hits > button").nth(2).click();
      ok("点颜料：复制", (await wrote(p)) === "#77492A", await wrote(p));
      ok("点颜料：没有开始找", (await S(p)).colors.length === 0);
      ok("点颜料：原处写已复制", /已复制\s*#77492A/.test(await p.locator(".insp-reading").innerText()), await p.locator(".insp-reading").innerText());
      for (const i of [0, 3]) {
        await p.locator(".find-row > button").nth(i).hover();
        const say = await p.locator(".dot-tip").innerText();
        const want = i ? num(say, /剩(\d+)张/) : num(say, /有(\d+)张/);
        await p.locator(".find-row > button").nth(i).click();
        ok(`点第 ${i + 1} 个圆点：和预告一样多`, (await S(p)).count === want, `${say} / ${(await S(p)).count}`);
      }
      ok("连点两个就叠两种", (await S(p)).colors.length === 2);
      ok("点圆点：剪贴板没动", (await wrote(p)) === "#77492A");
      await p.locator(".stroke-hits > button").nth(1).click();
      ok("找着的时候点颜料：查找没变", (await S(p)).colors.length === 2);
      await p.locator(".find-row > button").nth(0).click();
      ok("再点圆点：去掉这一种", (await S(p)).colors.length === 1);
      await p.close();
    },
    async 看图取色() {
      const p = await open("scope=all&view=g01");
      const r = await p.locator(".drop-host, .viewer-stage, .board").first().boundingBox();
      await p.mouse.move(r.x + r.width * 0.55, r.y + r.height * 0.45, { steps: 3 });
      ok("移动时只有小牌子", (await p.locator(".drop-live").count()) === 1 && (await p.locator(".drop-card").count()) === 0);
      const z = (await S(p)).zoom;
      await p.mouse.down(); await p.mouse.up();
      const n = num(await p.locator(".drop-card").innerText(), /有(\d+)张/);
      const hex = (await p.locator(".drop-hex").innerText()).trim();
      await p.keyboard.press("c");
      ok("按 C 复制吸到的色号", (await wrote(p)) === hex, await wrote(p));
      ok("复制以后还在看图，牌子留着", (await S(p)).view && (await p.locator(".drop-card").count()) === 1);
      await p.keyboard.press("Escape");
      let s = await S(p);
      ok("第一次 Esc：收起牌子，吸管还在", s.view && s.drop && !s.at);
      await p.keyboard.press("Escape");
      s = await S(p);
      ok("第二次 Esc：放下吸管，图还开着，大小没变", s.view && !s.drop && JSON.stringify(s.zoom) === JSON.stringify(z));
      await p.keyboard.press("Escape");
      ok("第三次 Esc：回到图库", !(await S(p)).view);
      await p.close();
      const q = await open("scope=all&view=g01&at=0.62,0.455");
      const m = num(await q.locator(".drop-card").innerText(), /有(\d+)张/);
      await q.keyboard.press("Enter");
      s = await S(q);
      ok("找同色：回到图库，和牌子上一样多", !s.view && s.count === m && m > 0 && n > 0, `${m} / ${s.count}`);
      await q.close();
    },
    async 窄窗() {
      const p = await open("insp=0&side=0&panel=0&colors=灰紫,樱粉,灰粉,+暖黄,+天蓝,+蓝", { width: 640, height: 480 });
      const strip = await p.locator(".strip").boundingBox();
      ok("六种颜色仍是一行，40 像素高", strip.height === 40, strip.height);
      ok("六种都露着，不用横着滚", await p.locator(".strip-words").evaluate((n) => n.scrollWidth <= n.clientWidth));
      await p.locator(".strip .k-token-action").nth(1).click();
      ok("点叉：只去掉这一种", (await S(p)).colors.length === 5);
      await p.locator(".strip-open").click();
      ok("微调：展开选色尺", (await p.locator(".ruler-panel").count()) === 1);
      const panel = await p.locator(".ruler-panel").boundingBox();
      const wall = await p.locator(".stage").first().boundingBox();
      ok("选色尺不盖住画作", panel.y + panel.height <= wall.y + 0.5, `${panel.y + panel.height} / ${wall.y}`);
      await p.getByRole("button", { name: "清空" }).first().click();
      ok("清空：一种不留", (await S(p)).colors.length === 0);
      await p.close();
    },
    async 不遮挡() {
      const p = await open("");
      const panel = await p.locator(".ruler-panel").boundingBox();
      const wall = await p.locator(".stage").first().boundingBox();
      ok("选色尺不盖住画作", panel.y + panel.height <= wall.y + 0.5, `${panel.y + panel.height} / ${wall.y}`);
      ok("没有以图搜图的东西", !/相似|样图|没那么像|以图/.test(await p.locator("#app").innerText()));
      await p.close();
    },
  };
  await Promise.all(Object.entries(jobs).map(([name, run]) => run().catch((e) => ok(name, false, e.message.split("\n").slice(0, 3).join(" ")))));
  await browser.close();
  console.log(bad ? `${bad} 项没过` : "全部通过");
  process.exitCode = bad ? 1 : 0;
})();
