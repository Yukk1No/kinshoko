// Run from the repository root. No CDP port. One Chromium with an isolated profile.
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const stage = process.argv[2] ?? "before";
assert(["before", "after"].includes(stage));
const root = path.resolve(__dirname, "../../..");
process.chdir(root);
const baseline = "41a40afc7d9dd808114535515678c30e6657e065";
const anchor = process.argv.includes("--anchor");
const recovery = process.argv.includes("--recovery");
assert(!(anchor && recovery));
const out = path.join(__dirname, (anchor ? "anchor-" : recovery ? "recovery-" : "") + stage);
fs.mkdirSync(out, { recursive: true });
const port = 43629;
const origin = "http://127.0.0.1:" + port;
const listeners = () => execFileSync("ss", ["-Hltnp", "sport = :" + port], { encoding: "utf8" }).trim();
const log = [],
  events = [];
const info = (...a) => {
  console.log(...a);
  log.push(a.join(" "));
};
const ps = () => execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" }).split("\n");
const changes = ["src/desktop/DeskGroupSwitcher.tsx"]; // Production paths replaced with git blobs only when replaying "before".
async function run() {
  const { createServer } = await import("vite");
  assert.equal(listeners(), "", "choose a free port");
  const profile = fs.mkdtempSync(path.join(root, "node_modules/.astra-boards-"));
  const owned = () =>
    ps()
      .filter((x) => x.includes("--user-data-dir=" + profile))
      .map((x) => x.trim().split(/\s/)[0]);
  let server, context;
  try {
    server = await createServer({
      configFile: "design/prototype/main-window-material/vite.config.ts",
      server: { host: "127.0.0.1", port, strictPort: true, open: false, hmr: false, watch: null },
      plugins: [
        require("./studies.cjs"),
        {
          name: "ux-boards-baseline",
          enforce: "pre",
          load(id) {
            const file = path.relative(root, id);
            if (stage === "before" && changes.includes(file)) {
              info("git show", baseline + ":" + file);
              return execFileSync("git", ["show", baseline + ":" + file], { encoding: "utf8" });
            }
          },
        },
      ],
    });
    await server.listen();
    const bound = listeners();
    info("Vite", bound);
    assert(bound.includes("127.0.0.1:" + port) && bound.includes("pid=" + process.pid + ","));
    context = await chromium.launchPersistentContext(profile, {
      executablePath: "/usr/bin/chromium",
      headless: true,
      deviceScaleFactor: 2,
      viewport: { width: 1280, height: 800 },
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
      serviceWorkers: "block",
      args: ["--disable-background-networking", "--no-first-run", "--disable-dev-shm-usage"],
    });
    const pids = owned();
    assert(pids.length > 0);
    info(
      "Playwright",
      require("playwright/package.json").version,
      "Chromium",
      context.browser().version(),
      "profile",
      path.basename(profile),
      "pids",
      ...pids,
    );
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      info("blocked", route.request().url());
      return route.abort();
    });
    const page = context.pages()[0];
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => window.addEventListener("error", (e) => console.warn("[window error]", e.message)));
    page.on("console", (msg) => {
      const line = msg.type() + " " + msg.text();
      events.push(line);
      if (!line.includes("[desk]") && !line.startsWith("debug")) console.log(line.slice(0, 320));
    });
    page.on("pageerror", (e) => {
      info("pageerror", e.stack);
      events.push("pageerror " + e.stack);
    });
    page.on("response", (res) => {
      if (res.status() >= 400) info("http", res.status(), res.url());
    });
    await page.clock.setFixedTime(new Date("2026-12-28T12:00:00+08:00"));
    const $ = (s) => page.locator(s);
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const key = (k) => page.keyboard.press(k);
    const wait = (ms) => page.waitForTimeout(ms);
    async function open(scene = "normal", width = 1280, height = 800, theme = "light", lang = "zh-CN") {
      info("scene", scene, width, height, theme, lang);
      events.push("scene " + [scene, width, height, theme, lang].join(" "));
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(
        origin +
          "/design/prototype/ux-boards/?variant=now&deep&bar=0&scene=" +
          scene +
          "&theme=" +
          theme +
          "&lang=" +
          lang,
        { timeout: 45000 },
      );
      const groups = $('[data-section="groups"]');
      await groups.waitFor({ timeout: 30000 });
      if (scene === "switch-error") await key("Control+2");
      else await groups.click();
      await $(".reference-groups").waitFor();
      await page.mouse.move(width - 10, height - 15);
      await wait(420);
    }
    const focused = () =>
      page.evaluate(() => {
        const e = document.activeElement;
        return [
          e.className,
          e.closest("[data-id]")?.dataset.id,
          e.closest("[data-member]")?.dataset.member,
          e.ariaLabel || e.innerText?.slice(0, 48),
        ];
      });
    async function shot(name, clip) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.querySelectorAll(".desk-picture img")].map((img) => img.decode()));
      });
      await wait(330);
      // Replay the full flow on the candidate, keeping the paired switcher and retry images.
      if (!anchor && stage === "after" && !/^(18|30|31|37|38)/.test(name)) {
        info("replayed", name, "focus", JSON.stringify(await focused()));
        events.push("replayed " + name);
        return;
      }
      const png = await page.screenshot({ path: path.join(out, name + ".png"), scale: "device", clip });
      const { width, height } = clip ?? page.viewportSize();
      assert.equal(png.readUInt32BE(16), width * 2);
      assert.equal(png.readUInt32BE(20), height * 2);
      info(name, width, height, "focus", JSON.stringify(await focused()));
      events.push("shot " + name);
    }
    try {
      await require(anchor ? "./anchor.cjs" : recovery ? "./recovery.cjs" : "./journey.cjs")({
        page,
        stage,
        open,
        shot,
        $,
        btn,
        key,
        wait,
        info,
        focused,
        events,
      });
    } catch (e) {
      info("interrupted", JSON.stringify(await focused()), (await $("body").innerText()).slice(-300));
      throw e;
    }
    assert(!events.some((x) => /^(pageerror|error |warning .*no reply)/.test(x)));
  } finally {
    try {
      await context?.close();
    } finally {
      await server?.close();
    }
    assert.deepEqual(owned(), []);
    fs.rmSync(profile, { recursive: true, force: true });
    info(
      "cleanup",
      JSON.stringify({ listeners: listeners(), browser: owned(), profileExists: fs.existsSync(profile) }),
    );
    fs.writeFileSync(path.join(out, "run.log"), log.join("\n") + "\n");
    fs.writeFileSync(path.join(out, "console.log"), events.join("\n") + "\n");
    assert.equal(listeners(), "");
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
