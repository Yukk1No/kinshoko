# 随软件分发的数据

## `builtin-approx-table.json`：内置近似对应表

由 [`tools/approx-table`](../../../tools/approx-table/README.md) 生成，不要手改。core crate 可以用 `include_str!` 嵌入。

```json
{
  "format": "kinshoko.builtin-approx-table",
  "format_version": 1,
  "table_version": 1,
  "vocabulary": {"name": "PixAI Tagger v1.0 (…)", "url": "https://huggingface.co/…/selected_tags.csv", "sha256": "…"},
  "categories": ["hair_color", "eye_color", "hairstyle", "bangs"],
  "pairs": [
    {"category": "eye_color", "a": "aqua_eyes", "b": "blue_eyes"}
  ]
}
```

| 字段 | 含义 |
|---|---|
| `format` | 固定为 `kinshoko.builtin-approx-table`，读取时先核对 |
| `format_version` | 文件结构的版本。结构变化（增删字段、改字段含义）才加一；读取方遇到不认识的版本应拒绝读取 |
| `table_version` | 表内容的版本，整数，从 1 开始。`pairs`、`categories` 或 `vocabulary` 有任何变化，生成脚本自动加一；内容不变则重跑也不变 |
| `vocabulary` | 生成时所用外部词表的名称、固定修订的下载地址与 SHA-256 |
| `categories` | 本表覆盖的类别：发色、瞳色、发型、刘海 |
| `pairs` | 相近的两个外部名称。无方向：查 `a` 时展开 `b`，查 `b` 时也展开 `a`。同一对只出现一次，`a` 按字母序小于 `b`；先按 `categories` 的顺序、再按 `a`、`b` 排序 |

约定：

- 表中只有外部名称（PixAI 词表中的名称，即标签的外部对应），不含资料库内的标签身份（`tag_id`）。查找时由外部对应找到库内标签；没有外部对应的标签不参与内置近似对应表。
- 相近关系不传递：表中有 `aqua_eyes`～`blue_eyes` 和 `blue_eyes`～`purple_eyes`，不表示 `aqua_eyes`～`purple_eyes`。
- 个人近似对应表优先于本表；本表更新不改动个人近似对应表中的条目。
- 文件为 UTF-8、LF 换行，每对占一行，便于审阅差异。

## `builtin-translation-table.json`：内置翻译表

由 [`tools/translation-table`](../../../tools/translation-table/README.md) 生成，不要手改。core crate 用 `include_str!` 嵌入（`TagTranslations::bundled()`）。

```json
{
  "format": "kinshoko.builtin-translation-table",
  "format_version": 2,
  "table_version": 4,
  "vocabulary": {"name": "PixAI Tagger v1.0 (…)", "url": "https://huggingface.co/…/selected_tags.csv", "sha256": "…"},
  "languages": ["zh-CN"],
  "entries": [
    {"external": "blue_eyes", "names": {"zh-CN": "蓝瞳"}, "aliases": [{"name": "蓝眼睛", "lang": "zh-CN"}]}
  ]
}
```

| 字段 | 含义 |
|---|---|
| `format` | 固定为 `kinshoko.builtin-translation-table`，读取时先核对 |
| `format_version` | 文件结构的版本；读取方遇到不认识的版本应拒绝读取 |
| `table_version` | 表内容的版本，整数，从 1 开始；`entries`、`languages` 或 `vocabulary` 有变化时生成脚本自动加一 |
| `vocabulary` | 生成时所用外部词表的名称、固定修订的下载地址与 SHA-256 |
| `languages` | 表中提供名称的语言；首版只有简体中文 `zh-CN` |
| `entries` | 先按命名空间（一般、作品、角色）分组，组内按 `external` 排序。`namespace` 省略时为 `general`，作品为 `work`，角色为 `character` |

覆盖：PixAI v1.0 词表中一般、元数据、作品与角色标签。元数据归入一般命名空间，作者与分级不进表。候选与入表数量见[生成说明](../../../tools/translation-table/README.md)。

资料库兼容入口的初始化规则（ADR-0003）：

- 外部名称首次进库时，按本表取得各语言的初始名称与别名；表中没有的外部名称照常进库，界面标明尚未翻译。
- 初始名称已是同命名空间另一个标签的名称时，外部对应落在那个标签上，不另建标签。
- 之后名称、别名属于画师的整理数据：重打标、本表更新都不改动画师已有的名称、别名与人工标签决定。
- 本表更新（或首次装上本表）时，库里仍尚未翻译（没有任何语言名称）的标签按新表补上初始名称与别名，这是它们的首次初始化；与库内其他标签冲突的名称或别名跳过，留给画师处理。
- 同一命名空间内，一个文字只是一个条目的名称或别名。

应用统一目录自 #78 起使用 [ADR-0006](../../../docs/adr/0006-application-tag-catalog.md) 的名称规则：

- 按命名空间和 Danbooru 外部对应取得默认名称。默认名称与别名单独保存。
- 显式偏好按统一标签身份与语言保存。偏好优先，即使文字等于当前默认也保留；恢复默认删除该语言的偏好。
- 没有偏好的标签随默认名称更新。被替换的默认名称留作可删除别名，删除记录在再次装载本表后仍有效。
- 旧库接入时保留原显示文字，等待显式选择。保存统一名称偏好会选择该标签的共享名称规则；单纯打开或登记资料库不会把旧文字保存为偏好。

## `han-forms.txt`：简体中文不用的汉字字形

由 [`tools/han-forms`](../../../tools/han-forms/README.md) 从 OpenCC（Apache-2.0）生成，不要手改。core crate 用 `include_str!` 嵌入，来源名称按文字判断语言时用它（`source_names::detect_lang`，ADR-0012）。

```text
# kinshoko.han-forms 1
# 注释行
[traditional]
鳴貧愛髮達…
[japanese]
髪絵氷顔黒…
```

- 第一行注明格式与版本，读取时核对；`#` 开头的行是注释。
- `[traditional]` 下是繁体字形（日文也可能这样写），`[japanese]` 下是日文新字体（GB 2312 与 Big5 都不收）；每行至多 64 个字，按码位排序。两组不重叠，都不含 GB 2312 里的字。
- 文件为 UTF-8、LF 换行。
