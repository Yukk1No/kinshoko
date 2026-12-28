# 复验

交付基线 48b4ac36dcae361c90c71d71d8790c1907ab4ee6。只在独立云端副本根目录运行。先保存截图目录，重跑会更新对应步骤和同名图片。不要在运行期间同时打开第二个浏览器。无需真实图库、桌面客户端或账号。

使用 Node 24.22.3、npm、仓内锁定 Vite 8.3.3、云端 Playwright 1.62.1、/usr/bin/chromium 156.0.8078.79、Noto CJK、ss、pgrep、ImageMagick 7、Python 3 和 Pillow 13。Playwright 由现有 NODE_PATH 解析。已核对 package.json，安装忽略生命周期脚本，未改锁。分支只新增 astra1229。直接用这个分支或把交付目录放在上述版本的根目录即可。无需应用 diff。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check -- src/search/ src/workspace/useFoldedSearch --maxWorkers=2
bash astra1229/check.sh
node astra1229/run.mjs base
node astra1229/run.mjs trial
node astra1229/run.mjs base extra
node astra1229/run.mjs trial extra
node astra1229/verify.mjs
python3 astra1229/gallery.py
python3 astra1229/images.py
git apply --check astra1229/prototype.diff
```

- check.sh 在新临时目录复制前端、检查入口与类型检查所需两份 JSON，运行后移除该副本。加 red 只把新增测试放入原版，预期失败。未运行全量检查。scripts/check.mjs:93–99 无过滤时会扫到 scripts 的测试，带过滤参数才只跑指定 Vitest。未执行 Rust、构建、CDP 批测。
- run.mjs 用生产 App 的 variant=now&deep&bar=0，复用仓内样例 IPC 和渐变图。Vite 加载钩子只替换 backend.ts 中的组、条件解析和浏览样例。trial 另在原始模块路径装入 source 内实际生产源码副本，样式按原 feature 层顺序引入。source 下的测试不会进入应用。无 UI 仿画。浏览器只访问当前回环地址。每次自动分配端口，ss 对照 PID，独立临时 profile，finally 关闭自启进程并清理。clean true true 表示目录和监听均消失。
- flow.txt 是 52 步主流程，extra.txt 是 12 步失败重试、反向条件、双击和短组复验。两者由 run.mjs 在当前页执行。页面导航后初次全墙浏览记在下一步。等待字体、渲染帧和 Playwright 控件就绪，延迟回应用明确释放信号。无轮询脚本或定时任务。
- sample.txt 从 24 行手写标签集合计算可核对的结果。t1 仅在非精确、未忽略时带 t16。只模拟这些标签查询。未模拟图库索引、原生压缩包、分级筛选、写入或真实相似词库。色块只代表卡片位置。左侧原样例固定总数与 24 行无关，以顶部张数和日志返回 ID 为准。
- verify.mjs 严格比较两版请求、结果、操作与焦点。若不同，先查两个 steps.json 的相同 label。快速双击中间态是否触发浏览可能随调度不同，保留原记录，不做重排。images.py 读原图对比差异边界，检查中性局部图确为逐像素裁切，绝不修改原图。gallery.py 生成总览、盲看和完整源码补丁。
- 对照原始交付时，在 astra1229 目录执行 `sha256sum -c SHA256SUMS`。这只用于重跑前，截图、日志及环境变化可改变校验值。
