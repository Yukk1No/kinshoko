// 生成 vendor/：应用样式的快照、真实的色卡画法与取色、图标，以及每张样图读出的主色。
// 要先在仓库根目录 npm ci。样图在 art/，取自第一轮两组原型，这里不重画。
import { execSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const vendor = path.resolve(here, "../vendor");
const require = createRequire(path.join(root, "package.json"));

// 样式：照 src/styles.css 的层与次序拼成一份，只去掉用不上的页面。
const skip = /pixiv|settings|backup|subscriptions|desktop|fidelity|legacy|welcome|splash|seal-fx|exit|import\.css|dialogs/;
const entry = fs.readFileSync(path.join(root, "src/styles.css"), "utf8");
const css = [...entry.matchAll(/@import "(.+?)" layer\((\w+)\);/g)]
  .filter(([, file]) => !skip.test(file))
  .map(([, file, layer]) => `/* src/${file.slice(2)} */\n@layer ${layer} {\n${fs.readFileSync(path.join(root, "src", file), "utf8").replaceAll('url("/fonts/', 'url("../../../public/fonts/')}\n}`);
fs.writeFileSync(path.join(vendor, "app-styles.css"), `/* 由 tools/build.mjs 从 src/ 拼成的快照，不要手改。 */\n@layer tokens, base, ui, layout, feature;\n${css.join("\n")}\n`);

execSync(`npx rolldown ${JSON.stringify(path.join(here, "stroke-entry.ts"))} --format iife --minify --file ${JSON.stringify(path.join(vendor, "stroke.js"))}`, { cwd: root, stdio: "inherit" });

// 图标：Kubai 线性，静态画出来。
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const line = await import(path.join(root, "node_modules/kubai-icons-react/dist/line/index.js")).catch(() => import(require.resolve("kubai-icons-react/line")));
const names = ["Search", "Palette", "Tag", "Copy", "Contrast", "Check", "X", "ChevronDown", "ChevronRight", "Pipette", "Crop", "Plus", "Download", "PanelRight", "PanelRightClose", "PanelLeftClose", "Trash", "Images", "GalleryVerticalEnd", "Pin", "LayoutDashboard", "Sparkles", "Image", "Undo2", "Minus", "Square", "Folder", "Settings", "FolderSearch", "ArrowLeft", "ChevronLeft", "Scan", "Maximize", "MoreHorizontal", "Inbox", "FolderOpen", "Globe", "Heart"];
const icons = {};
for (const name of names) {
  if (!line[name]) { console.log("没有图标", name); continue; }
  icons[name] = renderToStaticMarkup(createElement(line[name], { size: 16, strokeWidth: 1.75, trigger: "none", "aria-hidden": true }));
}

// 主色：用应用里的 paletteOf 从画好的图里读，不手填。
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<body></body>");
await page.addScriptTag({ path: path.join(vendor, "stroke.js") });
const art = {};
const px = path.join(vendor, "px");
fs.rmSync(px, { recursive: true, force: true });
fs.mkdirSync(px, { recursive: true });
const dir = path.resolve(here, "../art");
for (const file of fs.readdirSync(dir).sort()) {
  const src = `data:image/webp;base64,${fs.readFileSync(path.join(dir, file)).toString("base64")}`;
  const id = file.replace(".webp", "");
  // 双击打开网页时，浏览器不让读旁边图片文件的像素，所以另存一份能读的，吸管用到哪张才载入哪张。
  const small = await page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const k = Math.min(1, 760 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * k);
    canvas.height = Math.round(image.naturalHeight * k);
    const c = canvas.getContext("2d");
    c.imageSmoothingQuality = "high";
    c.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.86);
  }, src);
  fs.writeFileSync(path.join(px, `${id}.js`), `(window.PX ??= {})[${JSON.stringify(id)}] = ${JSON.stringify(small)};\n`);
  art[id] = await page.evaluate(async (url) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const c = new OffscreenCanvas(96, 96).getContext("2d");
    c.drawImage(image, 0, 0, 96, 96);
    const { data } = c.getImageData(0, 0, 96, 96);
    // 找颜色用的那一份：五种主色会漏掉夜景里的灯，所以按色相、深浅、鲜艳另分小格，占到千分之三就记下。
    const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const found = (px) => {
      const bins = new Map();
      for (let i = 0; i < px.length; i += 4) {
        const [r, g, b] = [lin(px[i]), lin(px[i + 1]), lin(px[i + 2])];
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        const [L, A, B] = [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
        const C = Math.hypot(A, B);
        const key = [Math.floor(L * 10), C < 0.03 ? 0 : C < 0.08 ? 1 : 2, C < 0.03 ? 0 : Math.floor(((Math.atan2(B, A) * 180) / Math.PI + 360) / 15)].join();
        const bin = bins.get(key) ?? [0, 0, 0, 0];
        bin[0] += L; bin[1] += A; bin[2] += B; bin[3]++;
        bins.set(key, bin);
      }
      const all = px.length / 4;
      return [...bins.values()].filter((b) => b[3] / all > 0.003).sort((a, b) => b[3] - a[3]).map(([L, A, B, n]) => {
        const [x, y] = [A / n, B / n];
        return [+(L / n).toFixed(3), +Math.hypot(x, y).toFixed(3), Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360), +(n / all).toFixed(3)];
      });
    };
    const tidy = (list) => list.map(({ hex, share }) => [hex, +share.toFixed(3)]);
    return { w: image.naturalWidth, h: image.naturalHeight, palette: tidy(window.Stroke.paletteOf(data, 96)), found: found(data) };
  }, src);
}
await browser.close();
fs.writeFileSync(path.join(vendor, "data.js"), `// 由 tools/build.mjs 生成，不要手改。\nwindow.ICONS = ${JSON.stringify(icons)};\nwindow.ART = ${JSON.stringify(art)};\n`);
console.log(Object.keys(icons).length, "个图标", Object.keys(art).length, "张图");
