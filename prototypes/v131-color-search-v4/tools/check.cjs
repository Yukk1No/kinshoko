// 三种记号都能跑同一套：MARK=b node tools/check.cjs
// 真的去点去拖：预告的张数和点下去是不是一样，复制会不会误改查找，Esc 退到哪一步。node tools/check.cjs
const { chromium } = require("playwright");
const path = require("node:path");
const url = `file://${path.join(__dirname, "..", "index.html")}?embed&`;
const enc = (q) => encodeURI(q).replaceAll("+", "%2B").replaceAll("#", "%23");
(async () => {
  const browser = await chromium.launch();
  const only = process.argv.slice(2);
  let [all, bad] = [0, 0];
  const ok = (name, pass, got = "") => { all++; if (!pass) bad++; console.log(`${pass ? "过" : "没过"}　${name}${pass ? "" : `　${got}`}`); };
  const open = async (query, size = { width: 1440, height: 900 }, dpr = 1) => {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: dpr });
    page.setDefaultTimeout(30000);
    page.on("pageerror", (e) => ok(`页面没有报错 ${query}`, false, e.message));
    await page.addInitScript(() => { window.wrote = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.wrote.push(t); } } }); });
    await page.goto(url + enc(/\bmark=/.test(query) ? query : `${query}&mark=${process.env.MARK ?? "a"}`));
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
      await p.locator(".drop-live").waitFor(); // 第一次要先把图读进来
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
      ok("展开以后条件和工具仍在一行", (await p.locator(".cond").boundingBox()).height < 40, (await p.locator(".cond").boundingBox()).height);
      const panel = await p.locator(".ruler-panel").boundingBox();
      const wall = await p.locator(".stage").first().boundingBox();
      ok("选色尺不盖住画作", panel.y + panel.height <= wall.y + 0.5, `${panel.y + panel.height} / ${wall.y}`);
      await p.getByRole("button", { name: "清空" }).first().click();
      ok("清空：一种不留", (await S(p)).colors.length === 0);
      await p.close();
    },
    async 顶栏让位() {
      const p = await open("");
      ok("选色区开着：顶栏没有颜色胶囊，只有一枚角标", (await p.locator(".topbar .color-chip").count()) === 0 && (await p.locator(".color-sum").innerText()).trim() === "3 种颜色");
      const seen = await p.locator(".color-sum > button").evaluate((n) => { const s = getComputedStyle(n); return [s.backgroundColor, s.boxShadow, n.querySelectorAll("svg").length].join(); });
      ok("角标没有底、没有边、没有叉", seen === "rgba(0, 0, 0, 0),none,0", seen);
      await p.locator(".color-sum > button").click();
      const chips = await p.locator(".topbar .color-chip").allInnerTexts();
      ok("收起选色区：顶栏写回完整条件", (await p.locator(".ruler-panel").count()) === 0 && chips.map((t) => t.trim()).join() === "灰紫,樱粉 或 暖黄", chips.join());
      await p.close();
    },
    async 看到即点到() {
      await Promise.all(["light", "dark"].map(async (theme) => {
        const p = await open(`scope=all&colors=&theme=${theme}`);
        const off = await p.evaluate(() => {
          const { washHex, BLEED, scale } = window.Wash;
          const { lch } = window.Lib;
          const c = document.querySelector(".hue .wash").getContext("2d", { willReadFrequently: true });
          const k = scale();
          const host = document.querySelector(".hue");
          let worst = 0;
          for (const lane of ["vivid", "muted"]) {
            const el = host.querySelector(`.${lane}`);
            for (let i = 1; i < 24; i++) for (const v of [0.25, 0.5, 0.75]) {
              const [x, y] = [(host.clientWidth * i) / 24, el.offsetTop + el.clientHeight * v];
              const d = c.getImageData((x + BLEED) * k - 4, (y + BLEED) * k - 2, 8, 4).data;
              const rgb = [0, 0, 0];
              for (let j = 0; j < d.length; j += 4) for (const t of [0, 1, 2]) rgb[t] += d[j + t] / 32;
              const lab = (hex) => { const o = lch(hex); return [o.L, o.C * Math.cos((o.h * Math.PI) / 180), o.C * Math.sin((o.h * Math.PI) / 180)]; };
              const a = lab(`#${rgb.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`);
              const b = lab(washHex(lane, x / host.clientWidth, v));
              worst = Math.max(worst, Math.hypot(...a.map((n, t) => n - b[t])));
            }
          }
          return worst;
        });
        ok(`色谱上看到的就是点到的颜色，${theme === "dark" ? "夜间" : "日间"}`, off < 0.045, off.toFixed(3));
        await p.close();
      }));
    },
    /** 记号只动边上：选中的一块里面，看到的仍然是要找的颜色。 */
    async 记号不染色() {
      await Promise.all([["light", 1], ["dark", 1], ["light", 2.2]].flatMap(([theme, dpr]) => ["a", "b", "c"].map(async (mark) => {
        const p = await open(`theme=${theme}&mark=${mark}&colors=暖黄,灰粉&cur=1`, undefined, dpr);
        const off = await p.evaluate((want) => {
          if (window.App.st.mark !== want) return 9; // 画的不是要测的那一种
          const { washHex, BLEED, scale } = window.Wash;
          const { lch } = window.Lib;
          const k = scale();
          const host = document.querySelector(".hue");
          const lab = (hex) => { const o = lch(hex); return [o.L, o.C * Math.cos((o.h * Math.PI) / 180), o.C * Math.sin((o.h * Math.PI) / 180)]; };
          let worst = 0;
          for (const [i, lane] of [[0, "vivid"], [1, "muted"]]) {
            const f = host.querySelector(`.frame[data-i="${i}"]`);
            const el = host.querySelector(`.${lane}`);
            for (const u of [0.2, 0.35, 0.65, 0.8]) {
              const [x, y] = [f.offsetLeft + f.offsetWidth * u, f.offsetTop + f.offsetHeight * 0.5];
              const d = host.querySelector(".wash").getContext("2d", { willReadFrequently: true }).getImageData((x + BLEED) * k - 4, (y + BLEED) * k - 2, 8, 4).data;
              const rgb = [0, 0, 0];
              for (let j = 0; j < d.length; j += 4) for (const t of [0, 1, 2]) rgb[t] += d[j + t] / 32;
              const a = lab(`#${rgb.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`);
              const b = lab(washHex(lane, x / host.clientWidth, (y - el.offsetTop) / el.clientHeight));
              worst = Math.max(worst, Math.hypot(...a.map((n, t) => n - b[t])));
            }
          }
          return worst;
        }, mark);
        ok(`${mark.toUpperCase()}，${theme === "dark" ? "夜间" : "日间"}${dpr > 1 ? `，缩放 ${dpr} 倍` : ""}：选中的颜料是足的，没有被记号染色`, off < 0.045, off.toFixed(3));
        await p.close();
      })));
    },
    /** 下面几项看的是主推画法 A 的墨横。 */
    async 墨横() {
      const p = await open("mark=a&colors=灰紫,暖黄");
      /** 第 i 种颜色每一截的正下方，有多少墨。 */
      const inkOf = (i) => p.evaluate((at) => {
        const k = window.Wash.scale();
        const c = document.querySelector(".hue .mark");
        const pad = -parseFloat(getComputedStyle(c).left);
        const W = document.querySelector(".hue").clientWidth;
        return [...document.querySelectorAll(`.hue .frame[data-i="${at}"]`)].map((f) => {
          const [a, b] = [Math.max(0, f.offsetLeft), Math.min(W, f.offsetLeft + f.offsetWidth)];
          const d = c.getContext("2d").getImageData((a + pad) * k, (f.offsetTop + f.offsetHeight + pad) * k, (b - a) * k, 12 * k).data;
          let n = 0;
          for (let j = 3; j < d.length; j += 4) if (d[j] > 128) n++;
          return n;
        });
      }, i);
      let [on, set] = [await inkOf(0), await inkOf(1)];
      ok("绕圈的两截底下都有墨", on.length === 2 && on.every((n) => n > 40), on.join());
      ok("不在微调的底下没有墨", set.every((n) => n === 0), set.join());
      await p.locator(".slip-main", { hasText: "暖黄" }).click();
      [on, set] = [await inkOf(1), await inkOf(0)];
      ok("点另一种来微调，墨横跟过去", on.every((n) => n > 40) && set.every((n) => n === 0), `${on} / ${set}`);
      const f = await p.locator('.frame[data-i="1"]').boundingBox();
      await p.mouse.move(f.x + f.width, f.y + f.height + 4);
      await p.mouse.down();
      await p.mouse.move(f.x + f.width + 300, f.y + f.height + 4, { steps: 8 });
      const seen = await S(p);
      await p.mouse.up();
      ok("抓住墨横的收笔往外拖，换到同色系", seen.tol === 2 && (await S(p)).tol === 2 && (await S(p)).colors.length === 2, JSON.stringify(seen.tol));
      await p.close();
    },
    async 极限色() {
      for (const theme of ["light", "dark"]) for (const [name, sel, i] of [["纯白", "white-rabbit", 0], ["鲜红", "white-rabbit", 4], ["纯黑", "ink-moon", 0], ["灰紫", "dusk-mauve", 0]]) {
        const p = await open(`scope=all&colors=&sel=${sel}&find=${i}&theme=${theme}`);
        const r = await p.evaluate((at) => {
          const box = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
          const lum = (css) => { box.clearRect(0, 0, 1, 1); box.fillStyle = css; box.fillRect(0, 0, 1, 1); const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); const d = box.getImageData(0, 0, 1, 1).data; return 0.2126 * f(d[0]) + 0.7152 * f(d[1]) + 0.0722 * f(d[2]); };
          const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
          const paper = getComputedStyle(document.querySelector(".inspector")).backgroundColor;
          const all = [...document.querySelectorAll(".find-row > button")];
          const rest = all.find((_, k) => k !== at);
          return [ratio(getComputedStyle(rest).color, paper), ratio(getComputedStyle(all[at], "::before").backgroundColor, paper), all[at].querySelectorAll("svg").length];
        }, i);
        ok(`${name}，${theme === "dark" ? "夜间" : "日间"}：没选的字过 4.5，选中的墨线过 3`, r[0] >= 4.5 && r[1] >= 3 && r[2] === 1, r.join());
        await p.close();
      }
    },
    async 看明度() {
      const p = await open("scope=all&colors=&sel=night-window");
      await p.locator('[data-act="values"]').click();
      ok("看明度时换成明度尺，不和找同色叠着", (await p.locator(".insp-ruler").isVisible()) && !(await p.locator(".find-row").isVisible()));
      await p.locator('[data-act="values"]').click();
      ok("关掉看明度，找同色回来", (await p.locator(".insp-ruler").count()) === 0 && (await p.locator(".find-row").isVisible()));
      await p.locator(".find-row > button").nth(1).hover();
      const fits = await p.locator(".insp-size").evaluate((n) => { const r = [...n.children].filter((c) => c.offsetWidth).map((c) => c.getBoundingClientRect()); return n.clientHeight === 24 && r.every((c, i) => !i || c.left >= r[i - 1].right - 0.5) && r.at(-1).right <= n.getBoundingClientRect().right + 6; });
      ok("找同色的预告写在尺寸行里，仍是一行", fits);
      await p.close();
    },
    async 字号() {
      const p = await open("scope=all&view=g01&at=0.62,0.455&insp=1");
      const q = await open("");
      const sizes = (page, s) => page.evaluate((sel) => [...new Set([...document.querySelectorAll(sel)].filter((n) => n.textContent.trim()).map((n) => getComputedStyle(n).fontSize))], s);
      const got = [...(await sizes(p, ".drops, .drops *")), ...(await sizes(q, ".ruler-panel, .ruler-panel *, .insp-look *"))];
      ok("字号只有 16、13、12", got.every((v) => ["16px", "13px", "12px"].includes(v)), got.join());
      await Promise.all([p.close(), q.close()]);
    },
    async 中等宽度() {
      const p = await open("", { width: 1304, height: 815 });
      ok("1304 宽的窗口：条件和三档在同一行", (await p.locator(".cond").boundingBox()).height < 40, (await p.locator(".cond").boundingBox()).height);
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
  // 一组一组来：同时开十几页，机器慢时会等到超时，看着像没过
  for (const [name, run] of Object.entries(jobs)) if (!only.length || only.includes(name)) await run().catch((e) => ok(name, false, e.message.split("\n").slice(0, 3).join(" ")));
  await browser.close();
  console.log(bad ? `${all} 项里 ${bad} 项没过` : `${all} 项全部通过`);
  process.exitCode = bad ? 1 : 0;
})();
