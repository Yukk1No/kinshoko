# Eagle 4.0 智能文件夹样本

给智能文件夹 S5a（#1192）核对 Eagle 智能文件夹格式用。`metadata.json` 和 `images/*/metadata.json` 是 Eagle 写出的原样字节，没有格式化，也没有改过；图片原件和缩略图没有放进来。

## 怎么做出来的

- Eagle 4.0.0（build 20260401，Windows x64，官方安装包 `Eagle-4.0-x64-build23.exe`），试用版，没有登录。版本号取自运行中 Eagle 的 `/api/application/info`。
- 资料库：按 Eagle 自己“新建资料库”写出的空 `metadata.json` 建在临时目录，再由 Eagle 打开。
- 普通文件夹、图片、标签、备注、来源链接、星级：用 Eagle 本地 API（`/api/folder/create`、`/api/item/addFromPaths`、`/api/v2/item/update`）。
- 智能文件夹：用 Eagle 自己的“新增智能文件夹”对话框建。`orca computer` 读不到 Eagle 的界面树，所以改为用 Eagle 的 `/api/script/inject` 在主窗口里操作这个对话框的 DOM：下拉框设值并触发 change，文字框输入，日期在 flatpickr 日历上点日子，标签和文件夹按选择面板返回的结果填入，最后点“新增智能文件夹”。条件 JSON 由 Eagle 的对话框代码生成并保存，不是手写的。“分组A”用 Eagle 的“新增群组”功能建，子项用“新增子智能文件夹”建。有三处没有走界面上的点击：对话框用它监听的打开事件打开；标签和文件夹的值直接写进选择框组件，写法与选择面板选完后一致，没有打开面板；“分组A”建好后直接改了 `name`（界面上会是重命名）。
- 每个智能文件夹的成员来自 Eagle 的 `/api/v2/smartFolder/getItems`，是 Eagle 自己的判断结果。

## 测试数据

所有图都在 2026-12-13（UTC+8）加进 Eagle。`blue-square`、`red-landscape` 导入前把文件创建时间改成 2020-01-15、修改时间改成 2021-03-01，其余文件的这两个时间都是 2026-12-13。

| 图 | 尺寸 | 标签 | 文件夹 | 来源链接 | 备注 | 星级 |
|---|---|---|---|---|---|---|
| blue-square.png | 400×400 | 蓝发、artist:某甲、少女 | 角色/女 | https://www.pixiv.net/artworks/1001 | 看高光 | 5 |
| red-landscape.png | 800×450 | 红发、artist:某乙 | 发型参考 | https://twitter.com/someone/status/2 | 配色参考 | 3 |
| green-portrait.jpg | 300×600 | artist:某甲、风景 | 背景 | https://www.pixiv.net/artworks/1003 | | 4 |
| gray-wide.jpg | 1200×300 | | | | | |
| yellow-small.png | 64×64 | R-18、artist:某丙 | 发型参考、背景 | https://example.com/yellow | 小图 高光 | 1 |
| purple-tall.png | 200×900 | 蓝发 | 角色 | https://example.com/purple | | 2 |
| child-only.png | 500×500 | 子文件夹测试 | 角色/女 | | | |
| plain.png | 320×240 | | | | | |

文件夹 id：角色 `MXLGZAQ2OKH7N`，女（角色的子文件夹）`MXLGZARCTL5JU`，发型参考 `MXLGZARJLAE1M`，背景 `MXLGZARRGB411`。

## 智能文件夹

“界面”一列是对话框里的选法；“规则”一列是 `property method value`，省略了 `$$hashKey`。日期值是所选那天本地零点的毫秒数（UTC+8）。文件夹的值存的是 id，表里写成名称。只有一组时组的设置写在规则前，默认是“任一项 / 满足”（`"match":"OR","boolean":"TRUE"`）。

| 名称 | 界面 | 规则 | Eagle 的成员 |
|---|---|---|---|
| 标签-任一 | 标签 任一项包含 蓝发、红发 | `tags union ["蓝发","红发"]` | blue-square、purple-tall、red-landscape |
| 标签-全部 | 全部满足；标签 全部包含 | `AND`；`tags intersection ["蓝发","artist:某甲"]` | blue-square |
| 标签-相等 | 标签 相等 蓝发 | `tags equal ["蓝发"]` | purple-tall |
| 标签-都不含 | 标签 不包含 R-18 | `tags identity ["R-18"]` | 除 yellow-small 外 7 张 |
| 标签-为空 | 标签 没有内容 | `tags empty []` | gray-wide、plain |
| 标签-有内容 | 标签 有内容 | `tags not-empty []` | 其余 6 张 |
| 作者-某甲 | 标签 任一项包含 artist:某甲 | `tags union ["artist:某甲"]` | blue-square、green-portrait |
| 分级-R18 | 标签 任一项包含 R-18 | `tags union ["R-18"]` | yellow-small |
| 文件夹-任一-角色 | 文件夹 任一项包含 角色 | `folders union ["MXLGZAQ2OKH7N"]` | purple-tall |
| 文件夹-任一-女 | 文件夹 任一项包含 女 | `folders union ["MXLGZARCTL5JU"]` | blue-square、child-only |
| 文件夹-全部 | 全部满足；文件夹 全部包含 发型参考、背景 | `AND`；`folders intersection [发型参考,背景]` | yellow-small |
| 文件夹-相等 | 文件夹 相等 发型参考 | `folders equal [发型参考]` | red-landscape |
| 文件夹-都不含 | 文件夹 不包含 背景 | `folders identity [背景]` | 除 green-portrait、yellow-small 外 6 张 |
| 文件夹-为空 | 文件夹 没有内容 | `folders empty []` | gray-wide、plain |
| 文件夹-有内容 | 文件夹 有内容 | `folders not-empty []` | 其余 6 张 |
| 文件夹名-包含 | 文件夹名 包含 发型 | `folderName contain "发型"` | red-landscape、yellow-small |
| 网址-包含 | 链接 包含 pixiv.net | `url contain "pixiv.net"` | blue-square、green-portrait |
| 网址-开头 | 链接 开头为 https://www.pixiv | `url startWith "https://www.pixiv"` | blue-square、green-portrait |
| 网址-其他方法 | 一组六条：结尾为、不包含、相等、正则、没有内容、有内容 | `url endWith / uncontain / equal / regex / empty "" / not-empty ""` | 全部 8 张 |
| 备注-包含 | 注释 包含 高光 | `annotation contain "高光"` | blue-square、yellow-small |
| 名称-包含 | 名称 包含 blue | `name contain "blue"` | blue-square |
| 名称-正则 | 名称 正则表达式 | `name regex "^(red\|green)-"` | green-portrait、red-landscape |
| 添加-早于 | 添加日期 早于 2026-12-01 | `createTime before [1796054400000]`，另有 `"import":"2026-12-01"` | 无 |
| 添加-晚于 | 添加日期 晚于 2026-12-01 | `createTime after [1796054400000]` | 全部 8 张 |
| 添加-之间 | 添加日期 在日期范围内 2026-12-01 至 2026-12-31 | `createTime between [1796054400000,1798646400000]`，`"import":"2026-12-01 至 2026-12-31"` | 全部 8 张 |
| 添加-当天 | 添加日期 等于 2026-12-13 | `createTime on [1797091200000]` | 全部 8 张 |
| 添加-最近 | 添加日期 在过去 7 天内 | `createTime within [7]` | 全部 8 张 |
| 创建日期-早于 | 创建日期 早于 2021-01-01 | `btime before [1609430400000]` | blue-square、red-landscape |
| 修改日期-晚于 | 修改日期 晚于 2026-01-01 | `mtime after [1767196800000]` | 除 blue-square、red-landscape 外 6 张 |
| 评分-五星 | 评分 是 ⭑⭑⭑⭑⭑ | `rating equal "5"` | blue-square |
| 评分-不是无 | 评分 不是 None | `rating unequal "none"` | 有星级的 5 张 |
| 评分-包含 | 评分 包含 4,5 | `rating contain "4,5"` | blue-square、green-portrait |
| 格式 | 格式 是 png；格式 不是 jpg | `type equal "png"`、`type unequal "jpg"` | 6 张 png |
| 尺寸 | 全部满足；宽度 大于 500；高度 范围 200~500；文件大小 大于等于 1 KB | `width > [500,0]`、`height between [200,500]`、`fileSize >= [1,0] unit "kb"` | gray-wide、red-landscape |
| 形状 | 形状 是 竖图；形状 是 自定义 16:9 | `shape equal "portrait"`、`shape equal "custom" width 16 height 9` | green-portrait、red-landscape |
| 颜色 | 颜色 相似 #3C7CDC；颜色 黑白 | `color similar "#3C7CDC"`、`color grayscale "#0087EF"` | blue-square、gray-wide、plain |
| 取反组 | 任一项 不满足；标签 任一项包含 artist:某甲 | `"boolean":"FALSE"`；`tags union ["artist:某甲"]` | 除 blue-square、green-portrait 外 6 张 |
| 组合-且或非 | 三组：全部满足（标签任一 蓝发/artist:某甲；链接包含 pixiv）；任一项满足（评分 5 / 评分 4）；全部 不满足（文件夹任一 背景） | 三个组，第三组 `"boolean":"FALSE"` | blue-square |
| 默认规则未改 | 打开对话框后只填名称 | `name contain ""` | 无 |
| 蓝发作品 | 标签 任一项包含 蓝发 | `tags union ["蓝发"]` | blue-square、purple-tall |
| └ 蓝发-五星 | 子智能文件夹；评分 是 5 | `rating equal "5"` | blue-square |
| 　└ 蓝发-五星-pixiv | 子智能文件夹；链接 包含 pixiv | `url contain "pixiv"` | blue-square |
| 分组A | 新增群组 | `"conditions":[]`、`"icon":"grid"` | 全部 8 张 |
| └ 分组A-作者某乙 | 子智能文件夹；标签 任一项包含 artist:某乙 | `tags union ["artist:某乙"]` | red-landscape |

## 和规格第 7 节不一致的地方

1. **文件夹规则不含子文件夹。** “文件夹-任一-角色”只有直接放在“角色”里的 purple-tall；只在子文件夹“女”里的 child-only 和 blue-square 不算。Kinshoko 的 `Folder` 连同子文件夹，所以 `folders` union、intersection、identity 转过来都是“范围有变化”。
2. **`createTime` 和 `btime` 不是同一个时间。** `createTime` 在界面上叫“添加日期”，按图的 `modificationTime`（加进 Eagle 的时间）判断。`btime` 叫“创建日期”，按图的 `btime` 判断；实测 `btime` 是文件本身的创建时间：两张 2020 年创建、今天才导入的图，`btime` 仍是 2020-01-15，所以落进“创建日期-早于 2021-01-01”。Kinshoko 迁入时收进时间先取 `btime`，没有才取 `modificationTime`（`library/eagle.rs` 的 `Item::collected_at`）。所以转成 `Collected` 时，`btime` 和收进时间对得上，算照原样；`createTime` 在文件创建时间和加进 Eagle 的时间不同的图上会转偏，应算范围有变化。规格把两者都当作照原样。
3. **日期规则多一个 `on`（“等于”某一天）**，规格没列。值和 `before` 一样是一天的零点。
4. **日期值的形状**：`value` 是毫秒数组，`before`/`after`/`on` 一个元素，`between` 两个，`within` 是 `[天数]`。都是建规则那台机器的本地零点；本样本在 UTC+8。`before` 和 `between` 的结束日包含当天：这一点读自 Eagle 4.0 的代码，样本里没有正好落在边界上的图。规则里另有 `import` 字段，存日期选择框显示的文字，随界面语言变化（这里是“2026-12-01 至 2026-12-31”），转换时应忽略。
5. **`$$hashKey` 写进了文件。** 每个组和每条规则都带 `"$$hashKey":"object:NNN"`，是 Eagle 界面框架留下的，真实资料库也会有。解析要忽略未知字段。
6. **子智能文件夹带界面状态字段**：`parent`（上一级 id）、`imageCount`、`depth`、`size`、`vstype`、`guidelines`、`styles`、`isVisible`、`index`、`isExpand`，没有 `description`。上一级的 `children` 里放完整的子项。Eagle 判断子项时连同上一级的条件一起判断（“蓝发-五星-pixiv”只有 blue-square），和规格说的嵌套一致。
7. **“群组”是 `conditions` 为空的智能文件夹**，带 `"icon":"grid"`，匹配全部图；它的子项只用自己的条件筛。规格没提群组；转换时空条件应当是“不限”，不是“转不了”。
8. **一条值为空的规则不匹配任何图。** 对话框的默认规则是 `name contain ""`，不改就保存，Eagle 里是空的（“默认规则未改”0 张）。按规格“整组都转不了时那一组不进条件”，这一组会被丢掉，结果变成全部图，范围反而变大。
9. **`folders` 还有 `equal`（相等）和 `not-empty`**，`tags` 还有 `not-empty`（规格已列）。`equal` 是“标签/文件夹集合正好相等”，属于转不了；`not-empty` 规格没列。
10. **`orderBy`、`sortIncrease`、`coverId` 没出现。** 新建的智能文件夹不写这些字段，大概只在改了排序或封面后才有。规格里“不转、不报告”这一行可以保留，但解析不能指望它们存在。
11. **其余转不了的规则会带上一个属性留下的值**：`width` 等数值是 `[500,0]` 这样的二元组，`fileSize` 另有 `unit`，`shape` 自定义另有 `width`、`height`，`color grayscale` 留着之前的颜色，`url empty` 的值是 `""`。这些都归“转不了”，报告里照原样列出即可。

## 仍未核实

- 只核对了 Eagle 4.0.0 一个版本；更早版本写出的字段可能不同。
- 规格表里的 `comments`（标注）、`duration`、`bpm` 没有放进样本，相机、拍摄参数和字体类规则也没有；它们都属于转不了，规则的字段形状见 Eagle 4.0 的规则定义（数值类是二元组，`duration` 另带 `unit`）。
- 标签分组、快速访问、密码文件夹、带批注的图没有放进样本。
