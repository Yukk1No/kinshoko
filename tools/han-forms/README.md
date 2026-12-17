# 汉字字形表生成脚本

生成 [`crates/kinshoko-core/data/han-forms.txt`](../../crates/kinshoko-core/data/README.md)：简体中文不用的汉字字形。来源名称按文字判断语言时用它认出只有汉字的日文和繁体中文（`source_names::detect_lang`，ADR-0012）。只用 Python 标准库（3.9 及以上）。

```bash
cd tools/han-forms
python han_forms.py build      # 写 crates/kinshoko-core/data/han-forms.txt
python han_forms.py check      # 确认数据文件与生成结果一致
python -m unittest             # 测试
```

第一次运行把 OpenCC 的两个字典文件下载到 `.cache/`，固定到 1.1.9 的提交并校验 SHA-256，哈希不符时拒绝使用。重复运行结果逐字节相同。

## 两组字形

| 组 | 取法 | 例 |
|---|---|---|
| `japanese` 日文新字体 | OpenCC 日文字形表 `JPVariants.txt` 的单字目标：与繁体写法不同，GB 2312 与 Big5 都不收 | 髪、絵、氷、顔、黒 |
| `traditional` 繁体字形 | OpenCC 繁转简表 `TSCharacters.txt` 的单字键：简体写法与它不同，不在 GB 2312 里，也不是日文新字体 | 鳴、貧、愛、髮、為 |

GB 2312 里的字简体中文照常使用（如“乾”“着”），两组都不收；GB 2312 以外但没有繁简之分的字（如“喆”“堃”）也不收，简体中文人名里的这些字不会被误认。

## 许可

字形取自 [OpenCC](https://github.com/BYVoid/OpenCC)（Copyright (c) 2010-2024 Carbo Kuo and contributors，Apache License 2.0）。
