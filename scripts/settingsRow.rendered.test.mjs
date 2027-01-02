import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { browserAvailable, LAUNCH_TIMEOUT } from "./layoutHarness.mjs";
import { COMBINED_RUNTIME_HTML, FIXTURE_HTML } from "./settingsRow.fixtures.mjs";

// 量法要连续换几种窗口大小，所以走 CDP。在单独的 node 进程里跑：vitest 的 jsdom 环境换掉了全局的 WebSocket。
// withCdp 负责隔离启动、超时与关闭后的清理。
const HARNESS = pathToFileURL(join(import.meta.dirname, "layoutHarness.mjs")).href;

const CDP_RUNNER = `
import { readFileSync } from "node:fs";
import { withCdp } from ${JSON.stringify(HARNESS)};

const payload = JSON.parse(readFileSync(0, "utf8"));
const measurements = await withCdp(async (send) => {
  const { frameTree } = await send("Page.getFrameTree");
  await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: payload.html });
  const results = [];
  for (const vp of payload.viewports) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const res = await send("Runtime.evaluate", {
      returnByValue: true,
      expression: \`(() => {
        const list = document.querySelector(".k-set-list");
        const lr = list.getBoundingClientRect();
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        const rows = [...document.querySelectorAll(".k-set-row")].map((row) => {
          const icon = row.querySelector(".k-list-icon");
          const text = row.querySelector(".k-list-text");
          const end = row.querySelector(".k-list-end");
          const controls = [
            ...end.children,
            ...end.querySelectorAll(".k-key, .k-seg-item, .k-btn, .k-switch, .k-pill, .k-select, .k-list-meta, .k-key-recorder"),
          ];
          const maxRight = Math.max(...controls.map((c) => c.getBoundingClientRect().right));
          const minLeft = Math.min(...controls.map((c) => c.getBoundingClientRect().left));
          const minControlWidth = Math.min(...controls.map((c) => c.getBoundingClientRect().width));
          const iconRect = icon ? icon.getBoundingClientRect() : null;
          const iconVisible =
            icon !== null &&
            iconRect !== null &&
            iconRect.width > 0 &&
            iconRect.height > 0 &&
            getComputedStyle(icon).display !== "none";
          const iconTextSplit = iconVisible
            ? text.getBoundingClientRect().top >= iconRect.bottom - 1
            : false;
          const meta = end.querySelector(":scope > .k-list-meta");
          const siblings = meta ? [...end.children].filter((c) => c !== meta) : [];
          const sibling = siblings[0] ?? null;
          const isRuntimeDisplay = row.classList.contains("is-runtime-display");
          const hasSelect = end.querySelector(":scope > .k-select") !== null;
          const rowWidth = Math.round(row.getBoundingClientRect().width);
          const endWidth = Math.round(end.getBoundingClientRect().width);
          const siblingWidth = sibling ? Math.round(sibling.getBoundingClientRect().width) : 0;
          const canFitBeside = meta && sibling ? 96 + 8 + siblingWidth <= endWidth : true;
          let metaBesideControl = true;
          let metaWidth = null;
          if (meta && sibling) {
            const mr = meta.getBoundingClientRect();
            const sr = sibling.getBoundingClientRect();
            metaBesideControl = mr.right <= sr.left + 1 && mr.top < sr.bottom - 1 && sr.top < mr.bottom - 1;
            metaWidth = Math.round(mr.width);
          }
          const brokenWords = [];
          const wordTargets = row.querySelectorAll(
            ".k-list-meta, .k-btn, .k-seg-item, .k-pill, .backup-replace, .settings-actions, .backup-snapshots",
          );
          for (const el of wordTargets) {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              const textContent = node.nodeValue ?? "";
              for (const m of textContent.matchAll(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g)) {
                if (m[0].length < 2) continue;
                const range = document.createRange();
                range.setStart(node, m.index);
                range.setEnd(node, m.index + m[0].length);
                const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
                if (lines > 1) brokenWords.push(m[0]);
              }
            }
          }
          const recorder = end.querySelector(".k-key-recorder");
          let recorderClip = null;
          if (recorder) {
            if (recorder.tagName === "TEXTAREA") {
              recorderClip =
                Math.round(
                  Math.max(recorder.scrollWidth - recorder.clientWidth, recorder.scrollHeight - recorder.clientHeight) *
                    10,
                ) / 10;
            } else {
              const cs = getComputedStyle(recorder);
              ctx.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
              const textW = ctx.measureText(recorder.placeholder).width;
              const innerW = recorder.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
              recorderClip = Math.round((textW - innerW) * 10) / 10;
            }
          }
          const verticalClip = [...row.querySelectorAll(".k-btn, .k-seg-item, .k-pill")].some((el) => {
            const ov = getComputedStyle(el).overflowY;
            if (ov !== "visible" && el.scrollHeight > el.clientHeight + 1) return true;
            if (el.scrollWidth > el.clientWidth + 1) return true;
            const label = el.querySelector(".k-label");
            if (label === null) return false;
            const lr2 = label.getBoundingClientRect();
            const er2 = el.getBoundingClientRect();
            return lr2.height > er2.height + 1 || lr2.right > er2.right + 1;
          });
          return {
            name: row.dataset.case,
            rowWidth,
            isRuntimeDisplay,
            selectNarrowFallback: hasSelect && rowWidth <= 220,
            canFitBeside,
            hasIcon: icon !== null,
            iconVisible,
            verticalClip,
            brokenWords,
            overflowRight: Math.round((maxRight - lr.right) * 10) / 10,
            overflowLeft: Math.round((lr.left - minLeft) * 10) / 10,
            wrapped: end.getBoundingClientRect().top >= text.getBoundingClientRect().bottom - 1,
            minControlWidth: Math.round(minControlWidth),
            iconTextSplit,
            metaBesideControl,
            metaWidth,
            recorderClip,
          };
        });
        const navTabsClipped = [...document.querySelectorAll(".k-set-tab")].filter((t) => {
          const span = t.querySelector(".k-label");
          return (
            t.scrollWidth > t.clientWidth + 1 ||
            (span !== null && span.getBoundingClientRect().right > t.getBoundingClientRect().right + 1)
          );
        }).length;
        const tabs = [...document.querySelectorAll(".k-set-tab")];
        const dialog = document.querySelector(".k-settings-dialog");
        const center = (tab) => {
          const r = tab.getBoundingClientRect();
          return [r.left + r.width / 2, r.top + r.height / 2];
        };
        const anchors = () => {
          const r = dialog.getBoundingClientRect();
          return { corner: [r.right, r.top], centers: tabs.map(center) };
        };
        const long = anchors();
        list.style.display = "none";
        const short = anchors();
        const hits = tabs.map((tab, i) => tab.contains(document.elementFromPoint(...long.centers[i])));
        list.style.removeProperty("display");
        return { listScrollOverflow: list.scrollWidth - list.clientWidth, navTabsClipped, rows, long, short, hits };
      })()\`,
    });
    results.push({ label: vp.label, tag: vp.tag, ...res.result.value });
  }
  const runtimeCombined = [];
  await send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: payload.combinedHtml });
  for (const w of [136, 148, 160]) {
    const res = await send("Runtime.evaluate", {
      returnByValue: true,
      expression: "(() => {" +
        "const g = document.querySelector('.k-set-group');" +
        "g.style.width = '" + w + "px';" +
        "const lr = document.querySelector('.k-set-list').getBoundingClientRect();" +
        "const range = document.createRange();" +
        "range.selectNodeContents(document.querySelector('.ver'));" +
        "const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;" +
        "const maxRight = Math.max(...[...document.querySelector('.k-list-end').children].map((c) => c.getBoundingClientRect().right));" +
        "const iconHidden = getComputedStyle(document.querySelector('.k-list-icon')).display === 'none';" +
        "return { width: " + w + ", versionLines: lines, overflowRight: Math.round((maxRight - lr.right) * 10) / 10, iconHidden };" +
      "})()",
    });
    runtimeCombined.push(res.result.value);
  }
  return { viewports: results, runtimeCombined };
});
process.stdout.write(JSON.stringify(measurements));
`;

const VIEWPORTS = [
  { label: "1280x800 @ 200%", tag: "1280", width: 640, height: 400, narrow: true },
  { label: "1106x1093 @ 200%", tag: "1106", width: 553, height: 546, narrow: true },
  { label: "1024x768 @ 200%", tag: "1024", width: 512, height: 384, narrow: true },
  { label: "872x800 @ 200%", tag: "872", width: 436, height: 400, narrow: true },
  { label: "704x800 @ 200%", tag: "704", width: 352, height: 400, narrow: true },
  { label: "640x800 @ 200%", tag: "640", width: 320, height: 400, narrow: true },
  { label: "1280x800 @ 175%", tag: "175-1280", width: 731, height: 457, narrow: true },
  { label: "1024x768 @ 175%", tag: "175-1024", width: 585, height: 439, narrow: true },
  { label: "872x800 @ 175%", tag: "175-872", width: 498, height: 457, narrow: true },
  { label: "1506x800 @ 200%", width: 753, height: 400 },
  { label: "1280x800 @ 150%", tag: "150", width: 853, height: 533, narrow: false },
  { label: "1280x800 @ 100%", tag: "100", width: 1280, height: 800, narrow: false },
];

// 样例是手写的 HTML：外层类名与产品对不上时，下面量到的就不是设置页的样子。这一条不用浏览器。
describe("settings row fixtures", () => {
  const source = (path) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const fixtures = [
    ["settingsRow.fixtures.mjs", FIXTURE_HTML + COMBINED_RUNTIME_HTML],
    ["settingsRow.layout.test.mjs", source("scripts/settingsRow.layout.test.mjs")],
  ];
  const classes = (html, name) =>
    [...html.matchAll(/class="([^"]+)"/g)].map((m) => m[1]).filter((value) => value.split(" ").includes(name));

  it.each(fixtures)("uses the list and select markup SettingsList and Select render: %s", (_name, html) => {
    const list = /<ul\s+className="([^"]*\bk-set-list\b[^"]*)"/.exec(source("src/ui/SettingsList.tsx"))[1];
    const value = /<Base\.Value className="([^"]+)"/.exec(source("src/ui/Select.tsx"))[1];
    expect(new Set(classes(html, "k-set-list"))).toEqual(new Set([list]));
    expect(classes(html, "k-select")).toHaveLength(classes(html, value).length);
    expect(classes(html, value).length).toBeGreaterThan(0);
  });

  it("uses the segment and replace-confirmation markup the settings pages render", () => {
    const html = FIXTURE_HTML;
    // 设置行里的分段都是 SegmentedControl，不是页面上的 Segmented。
    const segmented = source("src/ui/SegmentedControl.tsx");
    const group = /className=\{`(k-seg [\w-]+)/.exec(segmented)[1];
    const label = /<span className="([^"]*\bk-seg-label\b[^"]*)"/.exec(segmented)[1];
    expect(new Set(classes(html, "k-seg"))).toEqual(new Set([group]));
    expect(classes(html, "k-seg-item").length).toBeGreaterThan(0);
    expect(classes(html, label.split(" ").at(-1))).toEqual(classes(html, "k-seg-item").map(() => label));
    // 恢复偏好设置前的确认是风险提醒加一排按钮（ReplacePreview、ApplicationSettingsBackup）。
    const replace = /<div className="([^"]+)"/.exec(
      source("src/backup/BackupFileResult.tsx").split("function ReplacePreview")[1],
    )[1];
    const note = /<p className="([^"]+)"/.exec(source("src/ui/RiskNote.tsx"))[1];
    for (const name of [replace, note, "settings-actions"]) expect(classes(html, name)).toEqual([name]);
    expect(source("src/settings/ApplicationSettingsBackup.tsx")).toContain('className="settings-actions"');
  });
});

describe.runIf(browserAvailable())("settings row rendered geometry at 200% scale", () => {
  let measured = null;

  function getMeasurements() {
    if (measured) return measured;
    const raw = execFileSync(process.execPath, ["--input-type=module", "-e", CDP_RUNNER], {
      input: JSON.stringify({
        html: FIXTURE_HTML,
        combinedHtml: COMBINED_RUNTIME_HTML,
        viewports: VIEWPORTS,
      }),
      encoding: "utf8",
      // 给 CDP 超时后的退出和文件占用重试留时间。
      timeout: LAUNCH_TIMEOUT + 15_000,
    });
    const parsed = JSON.parse(raw);
    measured = {
      byLabel: new Map(parsed.viewports.map((entry) => [entry.label, entry])),
      runtimeCombined: parsed.runtimeCombined,
    };
    return measured;
  }

  it.each(VIEWPORTS)(
    "keeps the dialog corner and tab targets still across content heights at $label",
    ({ label }) => {
      const { long, short, hits } = getMeasurements().byLabel.get(label);
      expect(short).toEqual(long);
      expect(hits).toEqual([true, true]);
    },
    60000,
  );

  it.each(VIEWPORTS.filter((v) => v.narrow).map((v) => [v.label]))(
    "keeps every trailing and nested control inside the card edge at %s",
    (label) => {
      const result = getMeasurements().byLabel.get(label);
      const clipped = result.rows.filter(
        (r) => r.overflowRight > -1 || r.overflowLeft > -1 || r.minControlWidth <= 0 || r.verticalClip,
      );
      expect(clipped).toEqual([]);
      expect(result.listScrollOverflow).toBeLessThanOrEqual(1);
      expect(result.navTabsClipped).toBe(0);
    },
    60000,
  );

  it.each(VIEWPORTS.filter((v) => v.narrow).map((v) => [v.label]))(
    "keeps icon and title on the same line, status beside its control when room permits, no mid-word splits, and recorder prompt unclipped at %s",
    (label) => {
      const result = getMeasurements().byLabel.get(label);
      const splitIcons = result.rows.filter((r) => r.iconTextSplit);
      expect(splitIcons).toEqual([]);
      const visibleIconsAtUltraNarrow = result.rows.filter((r) => r.hasIcon && r.rowWidth <= 160 && r.iconVisible);
      expect(visibleIconsAtUltraNarrow).toEqual([]);
      const stackedMeta = result.rows.filter(
        (r) => !r.isRuntimeDisplay && !r.selectNarrowFallback && r.canFitBeside && !r.metaBesideControl,
      );
      expect(stackedMeta).toEqual([]);
      const midWordBreaks = result.rows.filter((r) => r.brokenWords.length > 0);
      expect(midWordBreaks).toEqual([]);
      const crampedMeta = result.rows.filter(
        (r) =>
          (r.name === "autotag-status" || r.name === "autotag-downloading-en" || r.name === "autotag-resume-en") &&
          r.metaWidth !== null &&
          r.metaWidth < 96,
      );
      expect(crampedMeta).toEqual([]);
      const clippedRecorders = result.rows.filter((r) => r.recorderClip !== null && r.recorderClip > 1);
      expect(clippedRecorders).toEqual([]);
    },
  );

  it("keeps the download status and both actions readable just above the narrow-card breakpoint", () => {
    const { rows } = getMeasurements().byLabel.get("1506x800 @ 200%");
    const download = rows.find((row) => row.name === "autotag-downloading-en");
    expect(download.rowWidth).toBeGreaterThan(440);
    expect(download.brokenWords).toEqual([]);
    expect(download.overflowRight).toBeLessThan(0);
    expect(download.overflowLeft).toBeLessThan(0);
    expect(download.verticalClip).toBe(false);
  });

  it.each(VIEWPORTS.filter((v) => v.narrow === false).map((v) => [v.label]))(
    "preserves single-line horizontal layout without clipping at %s",
    (label) => {
      const result = getMeasurements().byLabel.get(label);
      expect(result.listScrollOverflow).toBeLessThanOrEqual(1);
      const clippedOrWrapped = result.rows.filter((r) => r.overflowRight > -1 || r.wrapped || !r.metaBesideControl);
      expect(clippedOrWrapped).toEqual([]);
    },
  );

  it("preserves #826 .is-runtime-display sizing and #818 <=160px icon-hide at 136-160px", () => {
    const widths = getMeasurements().runtimeCombined;
    expect(widths.filter((w) => w.versionLines > 1 || w.overflowRight > -1 || !w.iconHidden)).toEqual([]);
  });
});
