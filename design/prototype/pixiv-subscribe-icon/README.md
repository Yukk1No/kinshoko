# “订阅”用文字还是图标

画师页未订阅卡片右边的按钮，四种写法叠在正式程序的界面上比较。只用来看，不进正式程序。基准是 `fix/pixiv-artist-card-layout` 的 `38ccfb03`；`src/` 与 `../pixiv-artists/` 都没有改，服务器只在内存里换掉这一个按钮。

```bash
npx vite --config design/prototype/pixiv-subscribe-icon/vite.config.ts      # 端口 1433
node design/prototype/pixiv-subscribe-icon/shoot.cjs <输出目录> [01 02 03 04]  # 拍对比图
```

打开 `http://127.0.0.1:1433/design/prototype/pixiv-subscribe-icon/`，参数：`v=a|b|c|d` 整页换一种，`compare` 四种同框；`theme=dark`、`density=160` 等同画师页样本。

- A 文字：V3 原样。
- B 收件盘：Kubai `InboxArrowDown`，纸面按钮。
- C 书架留位：Kubai `Library` 去掉一本，加一个加号。拼出来的样图，选中的话要按 `docs/agents/kubai-icons.md` 正式画。
- D 细圈加号：Kubai `PlusSmall`，指到时展开写出“订阅”。

截图与结论在 `screenshots/pixiv-artist-card-layout` 分支的 `v3-icon-compare/`。
