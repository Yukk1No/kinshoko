// 画出全部样图，从像素里算出配色与 6×6 的构图小样，写成 art/art.generated.js。
// 用法：NODE_PATH=$(npm root -g) node tools/build-art.cjs [只看这几张 id,id 输出目录]
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const PARTS = ["brush", "people", "places", "wear", "catalog", "catalog-more"].map((f) => read(`art/${f}.js`));
// 过程稿：同一张画的灰阶与线稿，和成图合成一个图集
const STUDIES = [["g08", "gray", "灰阶"], ["g08", "line", "线稿"], ["g01", "line", "线稿"]];
const inPage = ([id, study]) => {
  const a = Catalog.list.find((x) => x.id === id);
  const ctx = B.sheet(...a.size, a.long);
  a.draw(ctx);
  let c = ctx.canvas;
  if (study) {
    const [w, h] = [c.width, c.height];
    const blurred = (r) => {
      const q = B.canvas(w, h);
      const x = q.getContext("2d");
      x.filter = `grayscale(1) blur(${r}px)`;
      x.drawImage(c, 0, 0);
      return x.getImageData(0, 0, w, h).data;
    };
    const out = ctx.createImageData(w, h);
    const [p, q] = [blurred(study === "gray" ? 0.4 : 1.1), blurred(3.4)];
    for (let i = 0; i < p.length; i += 4) {
      // 线稿取两层模糊的差，暗的一侧才是线
      const v = study === "gray" ? p[i] : 255 - Math.min(1, Math.max(0, (q[i] - p[i] - 1.6) / 15)) ** 0.8 * 205;
      out.data[i] = v;
      out.data[i + 1] = v;
      out.data[i + 2] = v;
      out.data[i + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
  }
  const [w, h] = [c.width, c.height];
  const n = 90;
  const t = B.canvas(n, n);
  const x = t.getContext("2d");
  x.imageSmoothingQuality = "high";
  x.drawImage(c, 0, 0, n, n);
  const { colors, grid } = Color.read(x.getImageData(0, 0, n, n).data, n);
  return { w, h, colors, grid, src: c.toDataURL("image/webp", 0.84) };
};
(async () => {
  const [only, dir] = process.argv.slice(2);
  const browser = await chromium.launch();
  const open = async () => {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error(e.message));
    await page.setContent("<body></body>");
    await page.addScriptTag({ content: `${read("js/color.js")}\n${PARTS.join("\n")}\nwindow.Catalog=Catalog;window.B=B;` });
    return page;
  };
  const pages = await Promise.all([1, 2, 3].map(open));
  const list = await pages[0].evaluate(() => Catalog.list.map(({ id, title, kind }) => ({ id, title, kind })));
  const jobs = [...list, ...STUDIES.map(([of, study, name]) => {
    const a = list.find((x) => x.id === of);
    return { ...a, id: `${of}-${study}`, of, study, title: `${a.title} ${name}` };
  })].filter((j) => !only || only.split(",").includes(j.id));
  const queue = [...jobs];
  await Promise.all(pages.map(async (page) => {
    for (let j = queue.shift(); j; j = queue.shift()) Object.assign(j, await page.evaluate(inPage, [j.of ?? j.id, j.study]));
  }));
  await browser.close();
  if (only) return jobs.forEach((j) => fs.writeFileSync(path.join(dir, `${j.id}.webp`), Buffer.from(j.src.split(",")[1], "base64")));
  const pagesOf = { g08: ["g08", "g08-gray", "g08-line"], g01: ["g01", "g01-line"] };
  for (const [set, ids] of Object.entries(pagesOf)) ids.forEach((id, i) => Object.assign(jobs.find((j) => j.id === id), { set, page: i + 1, pages: ids.length }));
  const out = jobs.map(({ of, study, ...j }) => JSON.stringify(j)).join(",\n");
  fs.writeFileSync(path.join(root, "art/art.generated.js"), `// 由 tools/build-art.cjs 生成，不手改。\nwindow.ART = [\n${out}\n];\n`);
  console.log(`${jobs.length} 张，${(out.length / 1e6).toFixed(1)} MB`);
})();
