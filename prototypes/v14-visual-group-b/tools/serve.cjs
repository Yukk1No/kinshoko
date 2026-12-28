// 从仓库根目录起一个只读的本地服务，页面才能取到正式程序的令牌与字体。
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "../../..");
const TYPE = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png" };
exports.serve = () =>
  new Promise((ok) => {
    const s = http.createServer((q, r) => {
      const f = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.writeHead(404).end();
      r.writeHead(200, { "content-type": TYPE[path.extname(f)] ?? "application/octet-stream" });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${s.address().port}/prototypes/v14-visual-group-b/index.html`, close: () => s.close() }));
  });
