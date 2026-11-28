// 将 Vite 构建出的原型 JS 与 CSS 内联为单个可双击离线的 HTML 文件。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const protoDir = dirname(fileURLToPath(import.meta.url));
const distDir = join(protoDir, "dist");

const candidates = [
  join(distDir, "design", "prototype", "subscriptions-737", "index.html"),
  join(distDir, "index.html"),
];
const entryHtmlPath = candidates.find((p) => existsSync(p));
if (!entryHtmlPath) {
  throw new Error(`Cannot find built index.html in ${distDir}. Run vite build first.`);
}

const entryDir = dirname(entryHtmlPath);
let html = readFileSync(entryHtmlPath, "utf8");

function resolveAsset(relPath) {
  const cleaned = relPath.replace(/^[./]+/, "").replace(/^\//, "");
  const tryPaths = [
    resolve(entryDir, relPath),
    resolve(distDir, relPath.replace(/^(\.\.\/)+/, "")),
    resolve(distDir, cleaned),
  ];
  const found = tryPaths.find((p) => existsSync(p));
  if (!found) throw new Error(`Cannot resolve asset ${relPath} from ${entryDir}`);
  return found;
}

// 内联外部样式表（注意先处理其中的 relative url，如有的话）。
html = html.replace(/<link\b([^>]*\brel=["']stylesheet["'][^>]*)>/gi, (_match, attrs) => {
  const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(attrs);
  if (!hrefMatch) return _match;
  const cssPath = resolveAsset(hrefMatch[1]);
  const css = readFileSync(cssPath, "utf8").replace(/<\/style/gi, "<\\/style");
  return `<style>\n${css}\n</style>`;
});

// 去掉 modulepreload 链接，因为 JS 已内联。
html = html.replace(/<link\b[^>]*\brel=["']modulepreload["'][^>]*>\s*/gi, "");

// 内联模块脚本，转义 </script 防止 HTML 提前闭合脚本标签。
html = html.replace(/<script\b([^>]*\btype=["']module["'][^>]*)\bsrc=["']([^"']+)["'][^>]*><\/script>/gi, (_m, _attrs, src) => {
  const jsPath = resolveAsset(src);
  const js = readFileSync(jsPath, "utf8").replace(/<\/script/gi, "<\\/script");
  return `<script type="module">\n${js}\n</script>`;
});

const outPath = join(distDir, "subscriptions-737-prototype.html");
writeFileSync(outPath, html, "utf8");
const kb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
console.log(`Built single-file prototype: ${outPath} (${kb} KB)`);
