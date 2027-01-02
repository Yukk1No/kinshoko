// 从第一次打开做到教程结束的录屏：node evidence/harness/record.cjs [输出.mp4]
// 画面逐帧取自浏览器，按真实时间拼成 30 帧的 mp4；鼠标和按键提示是脚本画上去的，方便看清点了哪里。
const { mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");
const { execFileSync } = require("node:child_process");
const { open, chromium } = require("./drive.cjs");
const file = resolve(process.argv[2] ?? join(__dirname, "../recording/first-run.mp4"));
const frames = `${file}.frames`;
const SCALE = Number(process.env.SCALE ?? 1.5);

(async () => {
  rmSync(frames, { recursive: true, force: true }); mkdirSync(frames, { recursive: true });
  const b = await chromium.launch();
  const t = await open(b, { scale: SCALE });
  const { page, app } = t;
  await page.evaluate(() => {
    const hand = document.createElement("div");
    hand.id = "rec-hand";
    hand.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2v20l5-5 4 9 4-2-4-8h7z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    hand.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;translate:900px 620px";
    const key = document.createElement("div");
    key.id = "rec-key";
    key.style.cssText = "position:fixed;right:24px;bottom:72px;z-index:2147483647;pointer-events:none;padding:8px 16px;border-radius:8px;background:#111c;color:#fff;font:600 20px system-ui;opacity:0;transition:opacity .2s";
    document.body.append(hand, key);
  });
  const cdp = await t.context.newCDPSession(page);
  const shots = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const name = `${String(shots.length).padStart(5, "0")}.jpg`;
    writeFileSync(join(frames, name), Buffer.from(data, "base64"));
    shots.push({ name, at: metadata.timestamp });
    void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  let at = [900, 620];
  const place = (x, y) => page.evaluate(([x, y]) => void (document.getElementById("rec-hand").style.translate = `${x}px ${y}px`), [x, y]);
  const glide = async (x, y, ms = 650) => {
    const from = at, start = Date.now();
    for (let p = 0; p < 1; ) {
      p = Math.min(1, (Date.now() - start) / ms);
      const e = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
      at = [from[0] + (x - from[0]) * e, from[1] + (y - from[1]) * e];
      await Promise.all([page.mouse.move(...at), place(...at)]);
      await t.wait(12);
    }
  };
  const over = async (locator) => { const box = await locator.boundingBox(); await glide(box.x + box.width / 2, box.y + box.height / 2); };
  const click = async (locator) => { await over(locator); await t.wait(180); await page.mouse.down(); await t.wait(60); await page.mouse.up(); };
  const press = async (key) => {
    const show = (on) => page.evaluate(([key, on]) => { const el = document.getElementById("rec-key"); el.textContent = `按 ${key === "Enter" ? "回车" : key.toUpperCase()}`; el.style.opacity = on; }, [key, on]);
    await show(1); await page.keyboard.press(key); await t.wait(900); await show(0);
  };
  const drag = async (from, to, ms) => { await glide(...from); await page.mouse.down(); await glide(...to, ms); await page.mouse.up(); };
  const say = (name) => app.locator(".guide-card, .guide-end").getByRole("button", { name, exact: true });
  const read = (ms = 1900) => t.wait(ms);

  await app.getByRole("button", { name: "开始教程" }).waitFor();
  await app.locator(".startup-splash").first().waitFor({ state: "detached" });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1440 * SCALE, maxHeight: 900 * SCALE });
  await read(2600); await click(app.getByRole("button", { name: "开始教程" }));
  await t.says("先放几张图"); await read(2400);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click(app.locator(".k-btn", { hasText: "导入图片" }).first())]);
  await t.wait(500); await chooser.setFiles(t.own());
  await t.says("开始导入"); await read(); await click(app.getByRole("button", { name: "开始导入" }));
  const word = await t.word(); await read(2800); await click(t.search()); await t.wait(300);
  await t.search().pressSequentially(word, { delay: 320 }); await t.says("打好了就按回车"); await read(900); await press("Enter");
  await t.says("点一下想照着画的"); await read(); await click(app.locator(".wall .card").first());
  await t.says("按 P"); await read(1500); await press("p");
  await t.says("拖到画旁边"); await read(1300);
  const pin = page.locator(".d-pin").first();
  let box = await pin.boundingBox();
  await glide(box.x + box.width / 2, box.y + 80);
  for (let i = 0; i < 40 && (await pin.boundingBox()).width > 300; i++) { await page.mouse.wheel(0, 120); await t.wait(70); }
  box = await pin.boundingBox();
  await drag([box.x + box.width / 2, box.y + 50], [1150 + box.width / 2, 520], 900);
  await t.says("框一块屏幕"); await read(2200); await press("F1"); await t.wait(300);
  const lake = await app.locator(".wall .card").nth(1).boundingBox();
  await drag([lake.x + 12, lake.y + 30], [lake.x + lake.width - 12, lake.y + 190], 900); await t.wait(700);
  await click(page.frameLocator("iframe[title=capture]").locator('button[aria-label*="钉"]').first());
  await t.says("关闭后留在右下角"); await t.wait(500);
  box = await page.locator(".d-pin").nth(1).boundingBox();
  await drag([box.x + box.width / 2, box.y + 40], [1170 + box.width / 2, 160], 800); await read(2600); await click(say("选好了"));
  await t.says("点右上角的"); await read(2200); await click(app.locator(".k-win-btn.is-close").first());
  await t.hint.getByText("再把图库打开").waitFor(); await read(2400); await click(page.locator(".d-traybtn")); await t.wait(700); await click(page.locator(".d-trayicon").first());
  await t.says("五步都会了"); await read(3200); await click(say("完成")); await read(1600);
  await cdp.send("Page.stopScreencast");
  await b.close();

  const list = shots.map((one, i) => `file '${join(frames, one.name)}'\nduration ${Math.max(0.001, (shots[i + 1]?.at ?? one.at + 1) - one.at).toFixed(4)}`).join("\n");
  writeFileSync(join(frames, "list.txt"), `${list}\nfile '${join(frames, shots.at(-1).name)}'\n`);
  mkdirSync(dirname(file), { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", join(frames, "list.txt"), "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], { stdio: "inherit" });
  rmSync(frames, { recursive: true });
  console.log(`${shots.length} 帧，${(shots.at(-1).at - shots[0].at).toFixed(1)} 秒`);
})().catch((error) => { console.error(String(error).slice(0, 600)); process.exit(1); });
