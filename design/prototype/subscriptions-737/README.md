# 订阅页收藏与收图原型（#737）

#737 的一次性原型，不进正式程序。它跑的是正式程序的 `<App />`，后端换成 `backend.ts` 的假数据，订阅页换成 `ProtoMain.tsx`。`vite.config.ts` 只在构建时给 `src/` 里几个文件加钩子，不改源码。不联网、不写 pixiv、不改图库。

规则：pixiv 收藏和收进图库是两件独立的事。“收藏”会补上还没做的那一样；收图类动作不写 pixiv；取消 pixiv 收藏不动图库，提示里另给“也从图库删掉”。另外还演示了「我的收藏」的筛选和同步旧收藏、榜单周期切换。

构建成单个 HTML（在仓库根目录运行）：

```
npx vite build --config design/prototype/subscriptions-737/vite.config.ts
python3 design/prototype/subscriptions-737/inline.py
```

输出在 `dist/subscriptions-737.html`（不提交）。开发时用 `npx vite --config design/prototype/subscriptions-737/vite.config.ts`，端口 1437。结论定下来、写进规格之后，这个目录可以删掉。
