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
  const port = 32629,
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
      await page.screenshot({ path: folder + "/" + name + ".png", animations: "disabled" });
      assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
      console.log(name);
      if (["desktop", "small", "english"].includes(name)) {
        const heights = await page
          .locator(".welcome-choice")
          .evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height));
        console.log("Row heights", heights);
        assert.deepEqual(heights, [64, 64, 64, 64]);
      }
    };
    const show = async () => console.log((await page.locator("body").ariaSnapshot()).slice(-1100));
    const set = (o) => page.evaluate((o) => Object.assign(window.demo, o) && null, o);
    const calls = (k) => page.evaluate((k) => demo.calls.filter(([key]) => key === k).map(([, args]) => args), k);
    try {
      if (!process.argv.includes("--extra")) {
        await require("./steps.cjs")({ page, btn, key, click, go, snap, set, assert, calls });
        await report();
      }
      await require("./extra.cjs")({ page, btn, key, click, go, snap, set, assert, calls });
      await report();
      await page.setViewportSize({ width: 640, height: 480 });
      await go("lang=en");
      await btn("New library").waitFor();
      await snap("english");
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
