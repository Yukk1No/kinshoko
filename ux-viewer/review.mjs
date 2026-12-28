import { run } from "./runtime.mjs";
import assert from "node:assert/strict";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
const root = "ux-viewer/";
const summary = JSON.parse(readFileSync(root + "comparison.json", "utf8"));
for (const [src, hash] of Object.entries(summary.hashes)) {
  assert.equal(
    createHash("sha256")
      .update(readFileSync(root + src))
      .digest("hex"),
    hash,
    src,
  );
}
const phase = process.argv[2] || "after";
assert(["before", "after"].includes(phase));
const dest = process.argv[3] || ".cache";
assert([".cache", "ux-viewer"].includes(dest));
mkdirSync(dest, { recursive: true });
await run(async ({ open, page: p, diagnostics }) => {
  const first = (s) => p.locator(s).first();
  await open("theme=light&ground=dark", 1440, 900);
  await first(".card[data-id=p1]").dblclick();
  await first('.viewer:not([data-flight]) .viewer-image[src*="/p1/fit-"]').waitFor();
  const next = p.getByRole("button", { name: "下一张", exact: true });
  await next.click();
  await first('.viewer-image[src*="/p2/fit-"]').waitFor();
  await next.click();
  await first('.viewer-image[src*="/p3/fit-"]').waitFor();
  await first(".viewer-title").filter({ hasText: "_p1002.png" }).waitFor();
  await first(".viewer-title").hover();
  await first(".k-tip").waitFor();
  const tip = await first(".k-tip").innerText();
  assert.equal(tip, await first(".viewer-title").textContent());
  await first(".viewer-stage").hover();
  await p.keyboard.press("i");
  await first(".inspector[data-collapsed=false] .insp-stroke").waitFor();
  const samples = [];
  for (const width of [1440, 1140, 1040, 1000, 986, 970, 960, 950, 900, 800, 640, 1440]) {
    await p.setViewportSize({ width, height: 620 });
    await p.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.playState === "running" && a.effect.getComputedTiming().endTime < 1000)
          .map((a) => a.finished),
      );
    });
    const probe = await p.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const title = rect(".viewer-title"),
        tail = rect(".viewer-title-tail"),
        head = rect(".viewer-title-head"),
        nav = rect(".viewer-navigation");
      return {
        width: innerWidth,
        view: rect(".viewer").width,
        scrollX,
        title: title.width,
        head: head.width,
        tail: tail.width,
        visible: title.width > 1,
        fits: tail.right <= title.right + 0.1,
        clear: title.right <= nav.left,
      };
    });
    samples.push(probe);
    if (width === 970 || width === 986)
      await p.screenshot({
        path: dest + "/" + phase + "-file-" + width + ".png",
        scale: "device",
      });
  }
  if (phase === "after")
    for (const x of samples)
      if (x.visible) assert(x.clear && x.fits && (x.head === 0 || x.head >= 24), JSON.stringify(x));
  console.log(
    "图库页码",
    samples.map((x) => [x.width, x.view, x.title, x.head, x.fits, x.clear]),
  );
  await first(".viewer-back").click();
  await first(".viewer").waitFor({ state: "detached" });
  const focused = await p.evaluate(() => document.activeElement.dataset.wallItem);
  assert.equal(focused, "p2");
  console.log("鼠标返回", focused);
  const url = new URL("/ux-viewer/overview.html", p.url()).href;
  await p.goto(url);
  const thumbs = await p.evaluate(async () => {
    const imgs = Array.from(document.images);
    await Promise.all(
      imgs.map((img) => {
        img.loading = "eager";
        return img.decode();
      }),
    );
    return {
      count: imgs.length,
      min: Math.min(...imgs.map((i) => i.naturalWidth)),
      max: Math.max(...imgs.map((i) => i.naturalWidth)),
      links: [...document.querySelectorAll("a")]
        .map((a) => a.getAttribute("href"))
        .filter((href) => !href.startsWith("#")),
    };
  });
  for (const href of thumbs.links) assert(existsSync(root + href), href);
  assert.equal(thumbs.count, summary.pairs * 2);
  if (dest === ".cache") await p.screenshot({ path: dest + "/gallery-preview.png", scale: "css" });
  const result = { count: thumbs.count, linkCount: thumbs.links.length, min: thumbs.min, max: thumbs.max };
  console.log("索引", result);
  writeFileSync(
    dest + "/" + phase + "-review.json",
    JSON.stringify({ focused, tip, samples, gallery: result, diagnostics }, null, 2) + "\n",
  );
}, phase);
