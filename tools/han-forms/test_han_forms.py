import unittest

from han_forms import forms, render


class FormsTest(unittest.TestCase):
    def test_traditional_keeps_only_forms_simplified_chinese_does_not_use(self):
        ts = "鳴\t鸣\n乾\t乾 干\n髮\t发\n𠀾\t𠀾\n"
        traditional, _ = forms(ts, "")
        # “乾”在 GB 2312 里；“𠀾”的简体写法就是它自己。
        self.assertEqual(traditional, ["髮", "鳴"])

    def test_japanese_forms_exclude_simplified_and_traditional(self):
        ts = "髮\t发\n顔\t颜\n為\t为\n"
        jp = "髮\t髪\n亂\t乱\n繪\t絵\n顏\t顔\n爲\t為\n"
        traditional, japanese = forms(ts, jp)
        # “乱”在 GB 2312 里，简体中文也这样写；“為”Big5 也收，繁体中文也这样写。
        self.assertEqual(japanese, ["絵", "顔", "髪"])
        self.assertEqual(traditional, ["為", "髮"])

    def test_render_is_stable(self):
        text = render(["鳴"], ["髪"])
        self.assertEqual(text.splitlines()[2:], ["[traditional]", "鳴", "[japanese]", "髪"])


if __name__ == "__main__":
    unittest.main()
