"""内置翻译表生成脚本的测试。运行：python -m unittest（在本目录下）。"""

import hashlib
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

import translation_table as tt

HEADER = "\t".join(tt.COLUMNS) + "\n"


def tsv(*rows):
    return HEADER + "".join("\t".join(r) + "\n" for r in rows)


VOCAB_ROWS = [
    ("1girl", "0"),
    ("blue_eyes", "0"),
    ("hatsune_miku", "4"),
    ("2021", "0"),
    ("long_hair", "0"),
    ("highres", "5"),
    ("bkub", "1"),
    ("rating:s", "9"),
    ("bow", "0"),
    ("original", "3"),
]


def externals(candidates, kind=None):
    return [c.external for c in candidates if kind is None or c.kind == kind]


class SelectCandidates(unittest.TestCase):
    def test_general_meta_work_and_character_tags_in_vocabulary_order(self):
        got = tt.select_candidates(VOCAB_ROWS)
        self.assertEqual(externals(got, "general"), ["1girl", "blue_eyes", "long_hair", "bow"])
        self.assertEqual(externals(got, "meta"), ["highres"])
        self.assertEqual(externals(got, "work"), ["original"])
        self.assertEqual(externals(got, "character"), ["hatsune_miku"])

    def test_artists_ratings_and_years_are_never_candidates(self):
        got = externals(tt.select_candidates(VOCAB_ROWS))
        for name in ["bkub", "rating:s", "2021"]:
            self.assertNotIn(name, got)

    def test_rank_counts_within_the_category_and_limit_applies_per_category(self):
        got = tt.select_candidates(VOCAB_ROWS, limit=2)
        self.assertEqual(externals(got, "general"), ["1girl", "blue_eyes"])
        self.assertEqual(externals(got, "character"), ["hatsune_miku"])
        ranks = {c.external: c.rank for c in tt.select_candidates(VOCAB_ROWS)}
        self.assertEqual((ranks["long_hair"], ranks["bow"]), (4, 5))

    def test_meta_tags_share_the_general_namespace(self):
        ns = {c.external: c.namespace for c in tt.select_candidates(VOCAB_ROWS)}
        self.assertEqual(ns["highres"], "general")
        self.assertEqual(ns["original"], "work")
        self.assertEqual(ns["hatsune_miku"], "character")


class ParseTranslations(unittest.TestCase):
    def test_hash_in_external_name_is_not_a_comment(self):
        got = tt.parse_translations("# 注释\n" + HEADER + "#compass\t#COMPASS\n")
        self.assertEqual(got["#compass"].name, "#COMPASS")

    def test_reads_names_aliases_and_review_notes(self):
        got = tt.parse_translations(tsv(
            ("blue_eyes", "蓝瞳", "蓝眼睛|蓝眼", ""),
            ("long_hair", "长发", "", "改：长头发 → 长发，画师常说长发"),
            ("bow", "", "", "弃：蝴蝶结与弓多义"),
        ))
        self.assertEqual(got["blue_eyes"], tt.Row("蓝瞳", ("蓝眼睛", "蓝眼"), ""))
        self.assertEqual(got["long_hair"].review, "改：长头发 → 长发，画师常说长发")
        self.assertTrue(got["bow"].dropped)

    def test_trailing_empty_columns_may_be_left_out(self):
        got = tt.parse_translations(HEADER + "solo\t单人\nsmile\t微笑\t笑\n")
        self.assertEqual(got["solo"], tt.Row("单人", (), ""))
        self.assertEqual(got["smile"].aliases, ("笑",))
        with self.assertRaises(tt.TranslationError):
            tt.parse_translations(HEADER + "solo\n")

    def test_rejects_rows_that_are_incomplete_or_inconsistent(self):
        bad = [
            ("blue_eyes", "", "", ""),                 # 没有名称也没有弃用理由
            ("blue_eyes", "蓝瞳", "", "弃：多义"),      # 弃用了却还有名称
            ("blue_eyes", "", "", "弃："),             # 弃用没有理由
            ("blue_eyes", "蓝瞳", "蓝瞳", ""),          # 别名与名称相同
            ("blue_eyes", "蓝瞳", "蓝眼|蓝眼", ""),     # 别名重复
            ("blue_eyes", "蓝瞳", "", "随便写"),         # 审核栏只能空、改：或弃：
        ]
        for row in bad:
            with self.subTest(row=row), self.assertRaises(tt.TranslationError):
                tt.parse_translations(tsv(row))
        with self.assertRaises(tt.TranslationError):
            tt.parse_translations(tsv(("blue_eyes", "蓝瞳", "", ""), ("blue_eyes", "蓝眼", "", "")))
        with self.assertRaises(tt.TranslationError):
            tt.parse_translations("external\tname\n")


SOURCE = tt.VocabularySource("PixAI test", "https://example.invalid/selected_tags.csv", "0" * 64)


def cands(**kinds):
    out = []
    for kind, names in kinds.items():
        out += [tt.Candidate(n, kind, i + 1) for i, n in enumerate(names)]
    return out


class BuildTable(unittest.TestCase):
    CANDIDATES = cands(general=["1girl", "blue_eyes", "long_hair", "bow"])
    ROWS = tsv(
        ("1girl", "1个女孩", "单个女孩", ""),
        ("blue_eyes", "蓝瞳", "蓝眼睛", ""),
        ("long_hair", "长发", "", ""),
        ("bow", "", "", "弃：蝴蝶结与弓多义"),
    )

    def build(self, rows=None, previous=None, candidates=None, **more):
        parsed = {"general": tt.parse_translations(rows or self.ROWS)}
        parsed.update({k: tt.parse_translations(v) for k, v in more.items()})
        return tt.build_table(candidates or self.CANDIDATES, parsed, SOURCE, previous)

    def test_kept_rows_become_zh_cn_entries_sorted_by_external_name(self):
        table = self.build()
        self.assertEqual(table["format"], "kinshoko.builtin-translation-table")
        self.assertEqual(table["format_version"], 2)
        self.assertEqual(table["table_version"], 1)
        self.assertEqual([e["external"] for e in table["entries"]], ["1girl", "blue_eyes", "long_hair"])
        self.assertEqual(
            table["entries"][1],
            {"external": "blue_eyes", "names": {"zh-CN": "蓝瞳"},
             "aliases": [{"name": "蓝眼睛", "lang": "zh-CN"}]},
        )
        self.assertEqual(table["entries"][2]["aliases"], [])

    def test_work_and_character_entries_carry_their_namespace_after_general_ones(self):
        table = self.build(
            candidates=self.CANDIDATES + cands(meta=["highres"], work=["original"],
                                               character=["hatsune_miku"]),
            meta=tsv(("highres", "高分辨率", "", "")),
            work=tsv(("original", "原创", "", "")),
            character=tsv(("hatsune_miku", "初音未来", "初音", "")),
        )
        got = [(e["external"], e.get("namespace")) for e in table["entries"]]
        self.assertEqual(got, [("1girl", None), ("blue_eyes", None), ("highres", None),
                               ("long_hair", None), ("original", "work"),
                               ("hatsune_miku", "character")])

    def test_every_candidate_needs_a_row_in_its_own_category(self):
        with self.assertRaises(tt.TranslationError):
            self.build(candidates=self.CANDIDATES + cands(general=["smile"]))
        with self.assertRaises(tt.TranslationError):
            self.build(candidates=cands(general=["1girl", "blue_eyes", "long_hair"]))
        with self.assertRaises(tt.TranslationError):
            self.build(candidates=self.CANDIDATES + cands(character=["hatsune_miku"]),
                       work=tsv(("hatsune_miku", "初音未来", "", "")))

    def test_a_name_or_alias_may_belong_to_only_one_entry(self):
        clashes = [
            tsv(("1girl", "长发", "", ""), ("blue_eyes", "蓝瞳", "", ""), ("long_hair", "长发", "", ""),
                ("bow", "", "", "弃：多义")),
            tsv(("1girl", "1个女孩", "蓝眼", ""), ("blue_eyes", "蓝瞳", "蓝眼", ""), ("long_hair", "长发", "", ""),
                ("bow", "", "", "弃：多义")),
            tsv(("1girl", "1个女孩", "蓝瞳", ""), ("blue_eyes", "蓝瞳", "", ""), ("long_hair", "长发", "", ""),
                ("bow", "", "", "弃：多义")),
        ]
        for rows in clashes:
            with self.subTest(rows=rows), self.assertRaises(tt.TranslationError):
                self.build(rows)

    def test_meta_shares_the_general_namespace_but_work_and_character_do_not(self):
        with self.assertRaises(tt.TranslationError):
            self.build(candidates=self.CANDIDATES + cands(meta=["highres"]),
                       meta=tsv(("highres", "长发", "", "")))
        table = self.build(
            candidates=self.CANDIDATES + cands(work=["original"], character=["long_hair_chan"]),
            work=tsv(("original", "长发", "", "")),
            character=tsv(("long_hair_chan", "长发", "", "")),
        )
        self.assertEqual(len(table["entries"]), 5)

    def test_version_stays_for_same_content_and_goes_up_when_it_changes(self):
        first = tt.render_table(self.build())
        self.assertEqual(self.build(previous=first)["table_version"], 1)
        changed = self.ROWS.replace("长发\t\t", "长发\t长头发\t")
        self.assertEqual(self.build(changed, previous=first)["table_version"], 2)

    def test_rendering_is_stable_json_with_one_entry_per_line(self):
        text = tt.render_table(self.build())
        self.assertEqual(json.loads(text), self.build())
        self.assertIn('    {"external": "blue_eyes", "names": {"zh-CN": "蓝瞳"}', text)
        self.assertTrue(text.endswith("}\n"))


class BundledCharacters(unittest.TestCase):
    def test_chinatsu_names_keep_the_work_or_outfit_qualifier(self):
        with open(tt.DEFAULT_OUT, encoding="utf-8") as f:
            characters = {e["external"]: e for e in json.load(f)["entries"]
                          if e.get("namespace") == "character"}
        for external, expected in {
            "sunna_(zenless_zone_zero)": "千夏（绝区零）",
            "sunna_(afternoon_tea_break)_(zenless_zone_zero)": "千夏（午后茶歇）",
            "chinatsu_(blue_archive)": "千夏（蔚蓝档案）",
            "yoshikawa_chinatsu": "吉川千夏",
        }.items():
            with self.subTest(external=external):
                entry = characters[external]
                self.assertEqual(entry["names"]["zh-CN"], expected)
                self.assertNotIn("千夏", [a["name"] for a in entry["aliases"]])


class ReviewSample(unittest.TestCase):
    def test_sample_holds_every_correction_and_drop_plus_every_nth_unchanged_entry(self):
        candidates = cands(general=[f"tag_{i}" for i in range(10)] + ["fixed", "gone"],
                           character=["miku"])
        rows = {
            "general": tt.parse_translations(tsv(
                *[(f"tag_{i}", f"标签{i}", "", "") for i in range(10)],
                ("fixed", "改后", "", "改：原名 → 改后，原名不通"),
                ("gone", "", "", "弃：多义"),
            )),
            "character": tt.parse_translations(tsv(("miku", "初音未来", "", ""))),
        }
        text = tt.render_review(candidates, rows, every=4)
        lines = [ln for ln in text.splitlines() if not ln.startswith("#")]
        self.assertEqual(lines[0].split("\t"), tt.REVIEW_COLUMNS)
        picked = [(ln.split("\t")[0], ln.split("\t")[2]) for ln in lines[1:]]
        self.assertEqual(picked, [("general", "tag_0"), ("general", "tag_4"), ("general", "tag_8"),
                                  ("general", "fixed"), ("general", "gone"), ("character", "miku")])
        self.assertEqual(lines[1].split("\t")[1], "1")


class CommandLine(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        vocab = "tag_id,name,category,count\n0,1girl,0,0\n1,blue_eyes,0,0\n2,hatsune_miku,4,0\n"
        self.vocab = os.path.join(self.dir.name, "selected_tags.csv")
        with open(self.vocab, "w", encoding="utf-8", newline="") as f:
            f.write(vocab)
        self.sha = hashlib.sha256(vocab.encode()).hexdigest()
        self.rows = os.path.join(self.dir.name, "translations.tsv")
        with open(os.path.join(self.dir.name, "translations-character.tsv"), "w", encoding="utf-8") as f:
            f.write(tsv(("hatsune_miku", "初音未来", "初音", "")))
        self.out = os.path.join(self.dir.name, "table.json")
        self.review = os.path.join(self.dir.name, "review.tsv")

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = tt.main([*args, "--vocab", self.vocab, "--vocab-sha256", self.sha, "--limit", "10",
                            "--translations-dir", self.dir.name, "--out", self.out, "--review", self.review])
        return code, out.getvalue(), err.getvalue()

    def test_pending_lists_untranslated_candidates_then_build_and_check_agree(self):
        with open(self.rows, "w", encoding="utf-8", newline="") as f:
            f.write(tsv(("1girl", "1个女孩", "", "")))
        code, out, _ = self.run_cli("pending")
        self.assertEqual((code, out), (0, "general\t2\tblue_eyes\n"))
        self.assertEqual(self.run_cli("build")[0], 1)
        with open(self.rows, "a", encoding="utf-8", newline="") as f:
            f.write("blue_eyes\t蓝瞳\t蓝眼睛\t\n")
        self.assertEqual(self.run_cli("build")[0], 0)
        self.assertEqual(self.run_cli("check")[0], 0)
        with open(self.out, encoding="utf-8") as f:
            entries = json.load(f)["entries"]
        self.assertEqual([e.get("namespace") for e in entries], [None, None, "character"])
        with open(self.review, "a", encoding="utf-8") as f:
            f.write("stale\n")
        self.assertEqual(self.run_cli("check")[0], 1)

    def test_a_vocabulary_with_another_hash_is_refused(self):
        err = io.StringIO()
        with redirect_stderr(err):
            code = tt.main(["pending", "--vocab", self.vocab, "--vocab-sha256", "1" * 64,
                            "--translations-dir", self.dir.name])
        self.assertEqual(code, 1)
        self.assertIn("哈希不符", err.getvalue())


if __name__ == "__main__":
    unittest.main()
