# SELECT-1229 复现

使用 Yukk1No/kinshoko 隔离分支 proto/astra-select-1229 的独立干净副本。仅看结果可直接打开 blind.html、overview.html 或 shots 下 PNG，完全离线。ANSWER.md 单独给主持人。只有实验页使用假数据。请勿给生产入口接入这些回复。

## 原始材料

- M、Q、T 目录各是实际 src/ui 下的 CardMarks.tsx 和 CardMarks.test.tsx。M 与基线相同。Q.patch、T.patch 为相对 cd56545a64506e8a0d66035246401f47e9446e27 的全部生产与测试差异，实验工具和实拍素材三版共用。分支 src 保留 T。只取候选时在基线副本上运行 git apply --check 后 git apply 对应补丁。不要叠加两份。
- art.js 只在空白页绘制确定性原创湖景，无 UI。lab.py 将本地 PNG 响应给 /__thumb/，其他站点请求拦截。fixture.js 仅给仓内 variant=now 的样例 IPC 补数据，作品地址只用于前端解析，走本地模拟协议。目录与图片展示数据不构成完整数据库。后排 20 张用不同比例的卡槽和正方形画作，故有留边。主比较四页均为正方形。
- run.log 是同一浏览器的累积记录，含早期试跑。重拍同名取最后一次。red.log、Q.log、T.log、validation.log 记录检查。原流程用 python -i lab.py 分段执行，flows.py 是整合后的重放入口。原样右键保存曾在 Dock 复现后重开托盘执行，脚本将两条路径拆开独立重置。截图前等字体与渲染帧，冻结变换，时机、滚动条、字体和动画可能影响像素。脚本整合后只做语法核对，未另起浏览器重跑。

## 实跑

本次 Node 24.22.3，云端已装 Python 3.12、playwright、psutil、/usr/bin/chromium 156、Noto CJK。先核实端口空闲。在独立副本仓库根目录执行以下命令。需重放旧版本时先在副本内切换两个源文件，保留其它材料。脚本核对实际组件与代号，输出会覆盖副本下同名截图。

```sh
D=design/prototype/select-1229
npm ci --ignore-scripts --no-audit --no-fund
ss -ltnp 'sport = :14629'
node node_modules/vite/bin/vite.js --config design/prototype/main-window-material/vite.config.ts --host 127.0.0.1 --port 14629 --strictPort
```

另一终端核对监听 PID，在仓库根目录按所需版本执行一次。每次脚本只开一个临时无头浏览器并串行操作，退出清理 profile。原调查始终使用一个浏览器，靠 Vite 更新真实源文件。重拍三版可在同一个交互式 lab.py 中依次执行 flows.py，保持同一 profile。

```sh
D=design/prototype/select-1229
# 默认分支快照 T，无需改文件
python "$D/lab.py" T
# 生成对照页截图时使用目录里已有的实拍图
python "$D/lab.py" plates
```

如需单浏览器重拍三版，在全新隔离副本中先运行 `python -i design/prototype/select-1229/lab.py`，在 Python 中执行下段。仅在确认副本源文件与 T 一致时写入，最后恢复 T。Vite 终端完成后 Ctrl+C，并用 ss 再查。勿启动桌面端。

```python
import sys
source=D.parents[2]/'src/ui/CardMarks.tsx'
original=source.read_bytes()
assert original==(D/'T/CardMarks.tsx').read_bytes()
try:
    for k in ['M','Q','T','plates']:
        if k!='plates':
            source.write_bytes((D/k/'CardMarks.tsx').read_bytes())
            p.goto('about:blank')
        sys.argv=['lab.py',k]
        exec((D/'flows.py').read_text())
finally:
    source.write_bytes(original)
    stop()
```

## 定向检查

基线先只加补丁中的测试，执行 `npm run check -- src/ui/CardMarks.test.tsx`。两候选各自加入实现后跑 Q.log / T.log 顶部的过滤列表。最终检查用 validation.log 的参数。仓库全量 Vitest 包括 scripts 下 CDP 用例，这次按委托排除。
