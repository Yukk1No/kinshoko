// 真的去点：两套色卡会不会误改剪贴板、张数变不变、等待能不能取消。node tools/check.cjs
const { chromium } = require("playwright");
const path = require("node:path");
const url = `file://${path.join(__dirname, "..", "index.html")}?`;
(async () => {
  const browser = await chromium.launch();
  let bad = 0;
  const ok = (name, pass, got = "") => { if (!pass) bad++; console.log(`${pass ? "过" : "没过"}　${name}${pass ? "" : `　${got}`}`); };
  const open = async (query, size = { width: 1440, height: 900 }) => {
    const page = await browser.newPage({ viewport: size });
    page.on("pageerror", (e) => ok(`页面没有报错 ${query}`, false, e.message));
    // 记下每一次写剪贴板
    await page.addInitScript(() => { window.wrote = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.wrote.push(t); } } }); });
    await page.goto(url + encodeURI(query));
    await page.waitForSelector("html[data-ready]");
    return page;
  };
  const wrote = (p) => p.evaluate(() => window.wrote.join());
  const chips = (p) => p.locator(".search .color-chip").count();
  const total = (p) => p.locator(".result-count").innerText();
  const swatch = (p, i) => p.locator(".stroke-hits > button").nth(i);

  let p = await open("plan=1&colors=");
  await swatch(p, 0).click();
  ok("方案 1 点颜色：开始找", (await chips(p)) === 1);
  ok("方案 1 点颜色：剪贴板没动", (await wrote(p)) === "", await wrote(p));
  const box = await p.locator(".insp-stroke").boundingBox();
  const tag = await p.locator(".copy-tag > button").boundingBox();
  await p.mouse.click(tag.x + tag.width / 2, (box.y + box.height + tag.y) / 2);
  ok("方案 1 点空隙：没有反应", (await chips(p)) === 1 && (await wrote(p)) === "");
  await p.mouse.move(tag.x + tag.width / 2, tag.y + 14, { steps: 6 });
  await p.mouse.down(); await p.mouse.up();
  ok("方案 1 从颜色滑到纸签再点：复制同一种", (await wrote(p)) === "#193568", await wrote(p));
  ok("方案 1 点纸签：找的颜色没变", (await chips(p)) === 1);
  await swatch(p, 0).click();
  ok("方案 1 再点一次：不找了", (await chips(p)) === 0);
  await p.close();

  p = await open("plan=2&colors=");
  await swatch(p, 0).click();
  ok("方案 2 点颜色：复制", (await wrote(p)) === "#193568", await wrote(p));
  ok("方案 2 点颜色：没有开始找", (await chips(p)) === 0);
  await p.locator(".find-row > button").nth(0).click();
  await p.locator(".find-row > button").nth(4).click();
  ok("方案 2 点两个圆点：两种一起找", (await chips(p)) === 2);
  ok("方案 2 点圆点：剪贴板没动", (await wrote(p)) === "#193568");
  await p.close();

  p = await open("plan=2&panel&colors=暖黄,蓝|青");
  await p.locator(".joint").nth(1).click();
  ok("方案 2 把或改成和：三种都要有", (await chips(p)) === 3);
  const seg = async (name) => p.locator(".p2-spec .k-seg-item", { hasText: name }).click();
  await p.locator(".word-main").nth(0).click();
  const before = await p.locator(".frame").first().evaluate((n) => n.clientWidth);
  await seg("同色系");
  ok("方案 2 放宽一种：只有它的框变宽", (await p.locator(".frame").first().evaluate((n) => n.clientWidth)) > before && (await p.locator(".frame").nth(1).evaluate((n) => n.clientWidth)) === before);
  await p.close();

  p = await open("plan=1&panel&colors=暖黄");
  await p.locator(".pan-or").click();
  ok("方案 1 点或：还是一格，里面两种", (await chips(p)) === 1 && (await p.locator(".pan-hit").count()) === 2);
  await p.locator(".pan-new").click();
  await p.locator(".preset").nth(9).click();
  ok("方案 1 点还要有再选焦茶：两格", (await chips(p)) === 2);
  const wheel = await p.locator(".wheel").boundingBox();
  await p.mouse.move(wheel.x + 60, wheel.y + 60); await p.mouse.down(); await p.mouse.move(wheel.x + 150, wheel.y + 80, { steps: 5 }); await p.mouse.up();
  ok("方案 1 拖色轮：没有多出颜色", (await chips(p)) === 2);
  await p.close();

  for (const plan of [1, 2]) {
    p = await open(`plan=${plan}&ref=blue-ref&sel=blue-ref&open${plan === 1 ? "&refopen" : ""}`);
    const seen = new Set();
    for (const name of ["很像", "比较像", "有点像"]) {
      await p.locator('[data-act="sim"]', { hasText: name }).click();
      seen.add(`${await total(p)} ${await p.locator(".card").count()}`);
    }
    ok(`方案 ${plan} 三档相像程度：张数一直是 28`, [...seen].join() === "28 张 28", [...seen].join());
    const order = () => p.locator(".card").evaluateAll((n) => n.map((c) => c.dataset.id).join());
    const was = await order();
    await p.locator('[data-act="crop"]', { hasText: "眼睛" }).click();
    ok(`方案 ${plan} 等待时：墙没有变`, (await order()) === was);
    await p.keyboard.press("Escape");
    ok(`方案 ${plan} 按 Esc：取消，墙没有变`, (await p.locator('[data-act="cancel"]').count()) === 0 && (await order()) === was);
    if (plan === 1 && !(await p.locator(".p1-ref").count())) await p.locator(".ref-lead-main").click();
    await p.locator('[data-act="crop"]', { hasText: "眼睛" }).click();
    await p.locator('[data-act="cancel"]').waitFor({ state: "detached", timeout: 9000 });
    ok(`方案 ${plan} 等到读完：换成按眼睛排`, (await order()) !== was);
    await p.locator('[data-act="ref-x"]').click();
    ok(`方案 ${plan} 退出：图集叠回去`, (await p.locator(".card.is-stack").count()) === 1);
    await p.close();
  }

  for (const plan of [1, 2]) {
    p = await open(`plan=${plan}&insp=0`, { width: 640, height: 480 });
    await p.locator(".fold-find").click();
    ok(`方案 ${plan} 最窄窗口收起详情：点查找钮能选颜色`, (await p.locator(plan === 1 ? ".p1-box" : ".p2-spec").count()) === 1);
    await p.close();
  }
  // 底部控制条与折叠区
  p = await open("");
  const press = (name) => p.locator("#bar button", { hasText: name }).click();
  const has = async (sel) => (await p.locator(sel).count()) > 0;
  await press("方案 2");
  ok("控制条：切到方案 2", await has('#app[data-plan="2"] .p2-spec, #app[data-plan="2"] .find-row'));
  await press("夜间");
  ok("控制条：切到夜间", await has('html[data-theme="dark"]'));
  await press("以图搜图");
  ok("控制条：以图搜图", await has(".p2-deck"));
  for (const [plan, act] of [["方案 2", ".cut-more"], ["方案 1", ".pocket-face"]]) {
    await press(plan);
    const shut = await p.locator(".wall .card").count();
    await p.locator(act).click();
    const wide = await p.locator(".wall .card").count();
    ok(`${plan} 展开没那么像：28 张都在`, wide === 28 && shut < 28 && (await has(`${act}[aria-expanded="true"]`)), `${shut} ${wide}`);
    await p.locator(act).click();
    ok(`${plan} 再点收起`, (await p.locator(".wall .card").count()) === shut);
  }
  await press("临时读取一块");
  ok("控制条：临时读取，出现等待小条", await has(".slip"));
  await press("纯白与点缀色");
  ok("控制条：换场景时等待结束", !(await has(".slip")));
  await press("按颜色找图");
  ok("控制条：按颜色找图", await has(".p1-box"));
  await press("最窄 640");
  ok("控制条：最窄窗口收折", await has(".fold-find"));
  await press("宽窗口");
  await press("日间");
  ok("控制条：回到宽窗口与日间", !(await has(".fold-find")) && (await has('html[data-theme="light"]')));
  await p.close();

  await browser.close();
  console.log(bad ? `${bad} 项没过` : "全部通过");
  process.exitCode = bad ? 1 : 0;
})();
