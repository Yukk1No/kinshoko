# 切到订阅页的过渡（一次性原型）

回答一个问题：从图片页切到订阅页时用哪种过渡。三个方案：甲 纸展开、乙 上下翻、丙 从图标长出。维护者 2026-12-11 选了**乙**，已在 PR #1148 落地。这里的代码不进正式程序。

运行（仓库根目录，先 `npm ci`）：`npx vite --config design/prototype/subs-swap/vite.config.ts`，打开 <http://127.0.0.1:1433/>。
`?v=now|a|b|c` 换方案，`slow=1` 慢放八倍，`theme=dark|light`。环境变量 `PROTO_REAL=1` 时不换掉正式的 `usePageSwap`，看的是正式代码。

页面上跑的是正式程序的 `<App />`，后端是 [backend.ts](backend.ts) 的样本（订阅页已登录、带 R-18 作品，可看封印）。打包成单页：`npx vite build --config design/prototype/subs-swap/vite.config.ts && python3 design/prototype/subs-swap/inline.py`。
