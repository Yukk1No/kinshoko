"""生成 crates/kinshoko-core/data/han-forms.txt：简体中文不用的汉字字形（繁体字形与日文新字体）。

用法见 README.md。只用 Python 标准库（3.9 及以上）。
"""

import argparse
import hashlib
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUTPUT = ROOT / "crates" / "kinshoko-core" / "data" / "han-forms.txt"
CACHE = HERE / ".cache"

# OpenCC 1.1.9（Apache-2.0），固定到提交，校验 SHA-256。
OPENCC = "https://raw.githubusercontent.com/BYVoid/OpenCC/556ed22496d650bd0b13b6c163be9814637970ae/data/dictionary/"
SOURCES = {
    "TSCharacters.txt": "6b5a0a799bea2bb22c001f635eaa3fc2904310f0c08addbff275477a80ecf09a",
    "JPVariants.txt": "db09543db11ffd42a2556070f3d0a8e2c0168726463bd5f8d530f3e54a5afab8",
}

FORMAT = "kinshoko.han-forms 1"
PER_LINE = 64


def fetch(name):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(exist_ok=True)
        with urllib.request.urlopen(OPENCC + name) as response:
            path.write_bytes(response.read())
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != SOURCES[name]:
        path.unlink()
        sys.exit(f"{name} 的 SHA-256 不符：{digest}")
    return data.decode("utf-8")


def encodable(char, codec):
    try:
        char.encode(codec)
        return True
    except UnicodeEncodeError:
        return False


def in_gb2312(char):
    return encodable(char, "gb2312")


def in_big5(char):
    return encodable(char, "big5")


def pairs(text):
    for line in text.splitlines():
        if not line.strip():
            continue
        key, values = line.split("\t")
        yield key, values.split(" ")


def forms(ts_text, jp_text):
    """返回 (繁体字形, 日文新字体)，各为排好序的字符列表。

    - 日文新字体：OpenCC 日文字形表的单字目标，与繁体写法不同，GB 2312 与 Big5 都不收（如“髪”“絵”“顔”）。
    - 繁体字形：OpenCC 繁转简表的单字键，简体写法与它不同，不在 GB 2312 里（GB 2312 收的字简体中文照常用，
      如“乾”），也不是日文新字体（如“鳴”“髮”“為”）。
    """
    japanese = {
        value
        for key, values in pairs(jp_text)
        for value in values
        if len(value) == 1 and value != key and not in_gb2312(value) and not in_big5(value)
    }
    traditional = {
        key
        for key, values in pairs(ts_text)
        if len(key) == 1 and key not in values and not in_gb2312(key)
    }
    traditional -= japanese
    return sorted(traditional), sorted(japanese)


def render(traditional, japanese):
    lines = [
        f"# {FORMAT}",
        "# 由 tools/han-forms 生成，不要手改。字形取自 OpenCC 1.1.9（Apache-2.0）。",
    ]
    for section, chars in (("traditional", traditional), ("japanese", japanese)):
        lines.append(f"[{section}]")
        for start in range(0, len(chars), PER_LINE):
            lines.append("".join(chars[start : start + PER_LINE]))
    return "\n".join(lines) + "\n"


def build_text():
    return render(*forms(fetch("TSCharacters.txt"), fetch("JPVariants.txt")))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["build", "check"])
    args = parser.parse_args()
    text = build_text()
    if args.command == "build":
        OUTPUT.write_bytes(text.encode("utf-8"))
        print(f"写入 {OUTPUT.relative_to(ROOT)}（{len(text.encode('utf-8'))} 字节）")
    elif OUTPUT.read_bytes() != text.encode("utf-8"):
        sys.exit(f"{OUTPUT.relative_to(ROOT)} 与生成结果不一致，请运行 build")
    else:
        print("一致")


if __name__ == "__main__":
    main()
