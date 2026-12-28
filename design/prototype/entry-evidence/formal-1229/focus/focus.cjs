const { chromium } = require("playwright"),
  fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { execFileSync } = require("node:child_process");
const out = process.argv[2] || "trial";
assert(/^[a-z0-9_-]+$/.test(out));
const folder = require("node:path").join(__dirname, out);
assert(!fs.existsSync(folder), "Use a fresh directory name for screenshots");
async function run() {
  const { createServer } = await import("vite");
  const port = 32631,
    sockets = () => execFileSync("ss", ["-Hltnp", "sport = :" + port], { encoding: "utf8" });
  assert.equal(sockets(), "");
  const server = await createServer({
    configFile: "design/prototype/main-window-material/vite.config.ts",
    server: { port, host: "127.0.0.1", strictPort: true, open: false },
  });
  const profile = fs.mkdtempSync("node_modules/entry-profile-");
  let ctx;
  try {
    await server.listen();
    console.log(sockets());
    assert(sockets().includes("pid=" + process.pid + ","));
    ctx = await chromium.launchPersistentContext(require("path").resolve(profile), {
      headless: true,
      executablePath: "/usr/bin/chromium",
      deviceScaleFactor: 2,
      locale: "zh-CN",
      viewport: { width: 1280, height: 800 },
    });
    console.log(
      ctx.browser().version(),
      profile,
      execFileSync("pgrep", ["-f", "^/usr/lib/chromium/chromium .*" + profile], { encoding: "utf8" }),
    );
    const failures = [];
    const report = async () =>
      console.log(
        JSON.stringify(
          await page.evaluate(() =>
            demo.calls.filter(([k]) =>
              /^(create_library|register_library|start_import|cancel_import|remember_)/.test(k),
            ),
          ),
        ),
      );
    const page = ctx.pages()[0],
      base = "http://127.0.0.1:" + port;
    await ctx.route("**/*", (r) =>
      r
        .request()
        .url()
        .startsWith(base + "/")
        ? r.continue()
        : r.abort(),
    );
    page.setDefaultTimeout(12000);
    page.on("console", (m) => {
      if (!["debug", "info"].includes(m.type())) failures.push([m.type(), m.text().slice(0, 200)]);
    });
    page.on("pageerror", (e) => failures.push(["error", e.message]));
    const btn = (name) => page.getByRole("button", { name, exact: true }),
      key = (k) => page.keyboard.press(k),
      click = (name) => btn(name).click();
    const go = async (q = "") => {
      await page.goto(base + "/design/prototype/entry-evidence/?variant=now&" + q);
      await page.locator(".welcome-choice:enabled,.lib-add:enabled:visible").first().waitFor({ timeout: 60000 });
      await page.locator(".startup-splash").waitFor({ state: "detached" });
    };
    const snap = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(3, 3);
      if (!["small","desktop","wrong","english"].includes(name)) await page.screenshot({animations:"disabled"});
      if (["small","desktop","wrong","english"].includes(name)) await page.screenshot({ path: folder + "/" + name + ".png", animations: "disabled" });
      assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
      console.log(name);
      if (["desktop", "small", "english"].includes(name)) {
        const heights = await page
          .locator(".welcome-choice")
          .evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height));
        console.log("Row heights", heights);
        const en=name==="english";
        const labels=en?["New library","Open library","Restore from backup","Import library file"]:["新建图库","打开图库","从备份恢复","导入图库文件"];
        for(const label of labels)assert.equal(await btn(label).count(),1);
        const scope=page.locator(".welcome-card");
        console.log(await scope.ariaSnapshot());
        const rows=await scope.locator(".welcome-choice").evaluateAll(nodes=>nodes.map(n=>({
          name:n.querySelector("b").innerText,
          hint:document.getElementById(n.getAttribute("aria-describedby"))?.innerText??null,
          fits:n.getBoundingClientRect().bottom<=innerHeight && Array.from(n.querySelectorAll("b,.k-list-desc")).every(t=>t.scrollWidth<=t.clientWidth && t.getBoundingClientRect().right < n.lastElementChild.getBoundingClientRect().left)
        })));
        assert.deepEqual(rows.map(r=>r.name),labels);
        assert(rows.every(r=>r.fits));
        const hints=en?["Then import images or folders","Choose an existing Kinshoko library folder"]:["建好后导入图片或文件夹","选择已有的 Kinshoko 图库文件夹"];
        assert.deepEqual(rows.map(r=>r.hint),out.startsWith("before")?[null,null,null,null]:[...hints,null,null]);
        console.log(rows);
        assert.deepEqual(heights, [64, 64, 64, 64]);
      }
    };
    const show = async () => console.log((await page.locator("body").ariaSnapshot()).slice(-1100));
    const set = (o) => page.evaluate((o) => Object.assign(window.demo, o) && null, o);
    const calls = (k) => page.evaluate((k) => demo.calls.filter(([key]) => key === k).map(([, args]) => args), k);
    try {
      const { expect } = require("playwright/test");
      const namesZh = ["新建图库","打开图库","从备份恢复","导入图库文件"];
      const namesEn = ["New library","Open library","Restore from backup","Import library file"];
      const descriptionsZh = ["建好后导入图片或文件夹","选择已有的 Kinshoko 图库文件夹","",""];
      const descriptionsEn = ["Then import images or folders","Choose an existing Kinshoko library folder","",""];
      const verify = async (labels, hints, file) => {
        await btn(labels[0]).waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(3,3);
        await btn(labels[0]).focus();
        for (const [i,name] of labels.entries()) {
          const b = btn(name);
          if (i) await key("Tab");
          await expect(b).toBeFocused();
          await expect(b).toHaveAccessibleName(name);
          await expect(b).toHaveAccessibleDescription(hints[i]);
          assert.equal((await b.boundingBox()).height,64);
        }
        await key('Shift+Tab');
        await key('Shift+Tab');
        await expect(btn(labels[1])).toBeFocused();
        await page.screenshot({path: folder + "/" + file + ".png", animations: "disabled"});
        assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
        console.log(file,"4 accessible names and descriptions OK, 4 Tab stops in order");
      };
      await page.setViewportSize({width:640,height:480});
      await go();
      await verify(namesZh,descriptionsZh,"zh-light-open");
      await page.getByText(descriptionsZh[0],{exact:true}).click();
      await page.locator(".create-library input").waitFor();
      await click("返回");
      await btn("打开图库").waitFor();
      assert.deepEqual(await calls("create_library"),[]);
      await set({hold:true});
      await page.getByText(descriptionsZh[1],{exact:true}).click();
      await expect(page.locator(".welcome-choice:disabled")).toHaveCount(4);
      assert.equal((await calls("pick_folder")).length,1);
      await page.evaluate(()=>demo.release(null));
      await expect(page.locator(".welcome-choice:enabled")).toHaveCount(4);
      assert.deepEqual(await calls("register_library"),[]);
      assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
      console.log("Click each description, return/cancel: 0 writes");
      await go("lang=en&theme=dark");
      await verify(namesEn,descriptionsEn,"en-dark-open");
      await key("Space");
      await page.locator(".k-toast-title").filter({hasText:"no Kinshoko library here"}).waitFor();
      assert.deepEqual(await calls("register_library"),[{root:"D:\\素材"}]);
      await page.locator(".k-toast-action").click();
      await page.locator(".create-library input").waitFor();
      assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
      console.log("English Space open: single register, recover via toast");
      await page.setViewportSize({width:1280,height:800});
      await go("theme=dark");
      await verify(namesZh,descriptionsZh,"zh-dark-open");
      await key("Shift+Tab");
      await expect(btn("新建图库")).toBeFocused();
      await key("Space");
      await page.locator(".create-library input").waitFor();
      assert.deepEqual(await calls("create_library"),[]);
      assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
      console.log("Chinese Space new: form only, 0 writes");
      assert.deepEqual(failures, []);
    } catch (e) {
      console.log(failures);
      await show();
      throw e;
    }
  } finally {
    await ctx?.close();
    await server.close();
    fs.rmSync(profile, { recursive: true });
    assert(!fs.existsSync(profile));
    assert.equal(sockets(), "");
    assert.equal(
      require("node:child_process").spawnSync("pgrep", ["-f", "^/usr/lib/chromium/chromium .*" + profile]).status,
      1,
    );
    console.log("closed");
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
