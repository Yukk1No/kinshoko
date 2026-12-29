const { chromium } = require("playwright");
const { expect } = require("playwright/test");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const [stage, out = stage, mode = "all"] = process.argv.slice(2);
assert(["main", "before", "after"].includes(stage));
assert(/^[a-z0-9_-]+$/.test(out));
const folder = path.join(__dirname, out);
assert(!fs.existsSync(folder), "Use a fresh output directory");
const port = 32643;
const sockets = () => execFileSync("ss", ["-Hltnp", "sport = :" + port], { encoding: "utf8" });
async function run() {
  assert.equal(sockets(), "");
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: "design/prototype/main-window-material/vite.config.ts",
    envDir: false,
    server: { host: "127.0.0.1", port, strictPort: true, open: false },
  });
  const profile = fs.mkdtempSync(path.resolve("node_modules/revision-entry-"));
  const processArgs = ["-f", "^/usr/lib/chromium/chromium .*" + profile];
  let ctx;
  try {
    await server.listen();
    assert(sockets().includes("127.0.0.1:" + port));
    assert(sockets().includes("pid=" + process.pid + ","));
    ctx = await chromium.launchPersistentContext(profile, {
      executablePath: "/usr/bin/chromium", headless: true, locale: "zh-CN",
      viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2,
    });
    const pids = execFileSync("pgrep", processArgs, { encoding: "utf8" }).trim().split("\n");
    assert(pids.length);
    console.log("server", process.pid, "port", port, "chromium", pids[0], ctx.browser().version(), path.basename(profile));
    const base = "http://127.0.0.1:" + port;
    await ctx.route("**/*", (route) =>
      route.request().url().startsWith(base + "/") ? route.continue() : route.abort());
    const page = ctx.pages()[0];
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("console", msg => {
      if (msg.type() === "warning" || msg.type() === "error") errors.push([msg.type(),msg.text().slice(0,200)]);
    });
    page.on("pageerror", err => errors.push(["error",err.message]));
    fs.mkdirSync(folder);
    const btn = name => page.getByRole("button", { name, exact: true });
    const key = name => page.keyboard.press(name);
    const click = name => btn(name).click();
    const calls = k => page.evaluate(k => demo.calls.filter(([key]) => key === k).map(([,args])=>args), k);
    const set = o => page.evaluate(o=>{Object.assign(demo,o);}, o);
    const check = async () => {
      assert.deepEqual(await page.evaluate(()=>[...demo.missing]), []);
      assert.deepEqual(errors, []);
    };
    const report = async () => {
      await check();
      const issued = await page.evaluate(()=>demo.calls.filter(([k]) =>
        /^(pick_|open_package|inspect_share_package|suggest_share_library_name|register_library|unregister_library|create_library|start_import|cancel_import|remember_|import_share_package)/.test(k)));
      if (issued.length) console.log("commands",JSON.stringify(issued));
    };
    const go = async (q = "") => {
      if(page.url()!=="about:blank") await report();
      await page.mouse.move(3,3);
      await page.goto(base+"/design/prototype/entry-evidence/?variant=now&"+q);
      await page.locator(".welcome-choice:enabled,.lib-add:enabled:visible").first().waitFor({ timeout: 60000 });
      await page.locator(".startup-splash").waitFor({state:"detached"});
      await page.evaluate(()=>document.fonts.ready);
      await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.animationName==="welcome-in").map(a=>a.finished)));
    };
    const snap = async (name, keep = true) => {
      await page.evaluate(()=>document.fonts.ready);
      await page.screenshot({path:keep ? path.join(folder,name+".png") : undefined, animations:"disabled"});
      await check();
      if(keep)console.log("shot",name);
    };
    try {
      const api = { stage, mode, page, go, key, btn, click, set, calls, snap, expect, assert, check };
      if (!["flow","focus","through","toast","pane"].includes(mode)) await require("./welcome.cjs")(api);
      if (stage!=="main" && ["all","pane"].includes(mode)) await require("./pane.cjs")(api);
      if (stage!=="main" && ["all","toast"].includes(mode)) await require("./toast.cjs")(api);
      if (stage!=="main" && ["all","plus","focus"].includes(mode)) await require("./focus.cjs")(api);
      if (stage==="after" && ["all","through"].includes(mode)) await require("./through.cjs")(api);
      if (stage!=="main" && (mode==="all" || mode==="flow")) {
        await require("./actions.cjs")(api);
        await require("./steps.cjs")({...api, snap: name=>snap(name,false)});
        await require("./extra.cjs")({...api, snap: name=>snap(name,false)});
      }
      await report();
      console.log("PASS", stage, mode, "page/console errors and warnings: 0; unhandled IPC: 0");
    } catch(error) {
      console.log("console", errors, "unhandled IPC",await page.evaluate(()=>[...(window.demo?.missing??[])]));
      console.log((await page.locator("body").ariaSnapshot()).slice(-1100));
      throw error;
    }
  } finally {
    await ctx?.close();
    await server.close();
    fs.rmSync(profile,{recursive:true});
    assert(!fs.existsSync(profile));
    assert.equal(sockets(),"");
    assert.equal(spawnSync("pgrep",processArgs).status,1);
    console.log("verified closed");
  }
}
run().catch(e=>{ console.error(e); process.exitCode=1; });
