import { describe, expect, it } from "vitest";
import enLibrary from "../src/i18n/locales/en/library";
import enSubscriptions from "../src/i18n/locales/en/subscriptions";
import enWorkspace from "../src/i18n/locales/en/workspace";
import zhLibrary from "../src/i18n/locales/zh-CN/library";
import zhSubscriptions from "../src/i18n/locales/zh-CN/subscriptions";
import zhWorkspace from "../src/i18n/locales/zh-CN/workspace";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

// jsdom 不排版也不叠层：空状态短句在哪里换行、菜单与轻提示重叠时点到谁，只能在浏览器里看。
const STYLES = appStyles(undefined, { inlineFonts: true });

async function render(markup, measure) {
  const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css"><pre id="out"></pre>
    ${markup}
    <script>
      // 用 iframe 摆不同窗口大小的用例：等整页载完（包括各个 iframe 和它们的样式表），再等每一页的字体。
      const frames = [...document.querySelectorAll("iframe")];
      const loaded = frames.length ? new Promise((done) => addEventListener("load", done)) : document.fonts.ready;
      loaded
        .then(() => Promise.all(frames.map((frame) => frame.contentDocument.fonts.ready)))
        .then(() => {
          document.getElementById("out").textContent = JSON.stringify((${measure})());
        });
    </script>`;
  return readProbe(await dumpDom(page, { files: { "app.css": STYLES }, virtualTimeBudget: 3000 }), "out");
}

/** 每一句按画出来的行切开。 */
function lines() {
  return [...document.querySelectorAll("[data-lines]")].map((element) => {
    const text = element.firstChild;
    const rows = [];
    let top = null;
    for (let i = 0; i < text.length; i++) {
      const range = document.createRange();
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const box = range.getClientRects()[0];
      if (box && box.width > 0 && (top === null || Math.abs(box.top - top) > 4)) {
        rows.push("");
        top = box.top;
      }
      rows[rows.length - 1] += text.data[i];
    }
    return rows.map((row) => row.trim());
  });
}

describe.runIf(browserAvailable())("visual polish rendered geometry", () => {
  it("breaks the empty Details line after the comma, never inside a word", { timeout: 60000 }, async () => {
    const hint = (lang, text, width) =>
      `<div class="insp-empty" lang="${lang}" style="width:${width}px"><p class="k-description insp-empty-text k-phrases" data-lines>${text}</p></div>`;
    const [zh, zhNarrow, en] = await render(
      hint("zh-CN", zhWorkspace.inspector.empty, 200) +
        hint("zh-CN", zhWorkspace.inspector.empty, 160) +
        hint("en", enWorkspace.inspector.empty, 200),
      lines,
    );
    // 平时的宽度放得下一行；侧栏收窄后只在逗号后断开。
    expect(zh).toEqual(["选中图片后，这里显示它的详情"]);
    expect(zhNarrow).toEqual(["选中图片后，", "这里显示它的详情"]);
    expect(en.join(" ")).toBe(enWorkspace.inspector.empty);
    expect(en.at(-1).split(" ").length).toBeGreaterThan(1);
  });

  it("leaves no single character or word alone on the last line of a page empty state", {
    timeout: 60000,
  }, async () => {
    const texts = (library, subscriptions, workspace) => [
      ["title", workspace.empty.container],
      ["hint", workspace.empty.expandSmart],
      ["title", library.maintenance.update],
      ["hint", library.maintenance.reason],
      ...Object.entries(subscriptions.empty)
        .filter(([key]) => /Title$|Hint$/.test(key))
        .map(([key, text]) => [key.endsWith("Title") ? "title" : "hint", text]),
      ...Object.entries(subscriptions.browse)
        .filter(([key]) => key.startsWith("empty"))
        .map(([, text]) => ["title", text.replace("{{word}}", "初音未来")]),
    ];
    const cases = [
      ...texts(zhLibrary, zhSubscriptions, zhWorkspace).map((entry) => ["zh-CN", ...entry]),
      // 一段没有标点、自己就比一行宽的中文：退回段内断行，末行也不能只剩一个字。
      ["zh-CN", "title", "这个图库里的智能文件夹还没有任何符合条件的参考图"],
      ...texts(enLibrary, enSubscriptions, enWorkspace).map((entry) => ["en", ...entry]),
    ];
    // 640 宽窗口在 200% 缩放下，主区里约剩 216；其余是常见的窄窗。
    const widths = [264, 328, 448];
    const markup = widths.flatMap((width) =>
      cases.map(
        ([lang, kind, text]) =>
          `<div class="k-empty is-page" lang="${lang}" style="width:${width}px">${
            kind === "title"
              ? `<h2 class="k-title" data-lines>${text}</h2>`
              : `<p class="k-empty-hint" data-lines>${text}</p>`
          }</div>`,
      ),
    );
    const drawn = await render(markup.join(""), lines);
    expect(drawn).toHaveLength(widths.length * cases.length);
    const lonely = drawn.filter((rows, index) => {
      const last = rows.at(-1);
      const units = cases[index % cases.length][0] === "en" ? last.split(" ") : [...last.replace(/[\p{P}\s]/gu, "")];
      // 英文两三个词的短句分成两行时，末行一个词是正常的。
      const short = cases[index % cases.length][0] === "en" && rows.join(" ").split(" ").length <= 3;
      return rows.length > 1 && !short && units.length < 2;
    });
    expect(lonely).toEqual([]);
  });

  it("puts an open menu above a toast, and the toast above a dialog", { timeout: 60000 }, async () => {
    const at = "position:fixed;left:100px;top:100px;width:240px;height:80px;margin:0;transform:none;translate:none";
    const markup = `
      <div class="k-toasts" style="left:60px;top:60px;right:auto;bottom:auto;height:300px;transition:none">
        <div class="k-notice k-toast" id="toast" style="left:0;top:0;right:auto;bottom:auto;width:320px;height:160px;transform:none"></div>
      </div>
      <div class="k-positioner" id="menu" style="${at}"></div>
      <div class="k-dialog" id="dialog" style="position:fixed;left:40px;top:40px;width:500px;height:400px;margin:0;transform:none;translate:none"></div>`;
    const hits = () => {
      const hit = (x, y) => document.elementFromPoint(x, y)?.id;
      // 菜单与提示重叠处、只有提示处、提示容器空着的地方。
      return [hit(150, 140), hit(70, 200), hit(150, 300)];
    };
    expect(await render(markup, hits)).toEqual(["menu", "toast", "dialog"]);
  });

  it("keeps a persistent toast above an open dialog but clear of its footer, down to the smallest window", {
    timeout: 60000,
  }, async () => {
    // 结构照 Dialog.Portal 与 Toast.Portal 画出来的那样（选择器对不对得上真实组件由 src/ui/Toast.test.tsx 看着）。
    // 只给 Base UI 会写的变量，位置、叠放与展开都由应用的样式算。
    const heights = [44, 62, 44];
    const toasts = (count, expanded) =>
      heights
        .slice(0, count)
        .map((height, index) => {
          const offset = heights.slice(0, index).reduce((sum, h) => sum + h, 0);
          return `<div class="k-notice k-toast" ${index === 0 ? "data-front" : ""} ${expanded ? "data-expanded" : ""}
            style="--toast-index:${index};--toast-offset-y:${offset}px;--toast-height:${height}px;--toast-swipe-movement-x:0px;--toast-swipe-movement-y:0px">
            <div class="k-notice-row k-toast-content" ${expanded ? "data-expanded" : index ? "data-behind" : ""}>
              <span class="k-notice-icon k-toast-icon"></span>
              <div class="k-notice-text k-toast-text"><h2 class="k-notice-title k-toast-title">4 个旧名称待确认</h2></div>
              <button class="k-notice-action is-main k-toast-action">逐个确认</button>
            </div></div>`;
        })
        .join("");
    const page = ({ dialog, count, expanded }) => `<!doctype html><meta charset="utf-8">
      <link rel="stylesheet" href="app.css">
      <body style="--k-notice-right:24px;--k-notice-bottom:76px">
        <div data-base-ui-portal><div class="k-toasts" style="--toast-frontmost-height:${heights[0]}px">${toasts(count, expanded)}</div></div>
        ${
          dialog
            ? `<div data-base-ui-portal><div class="k-backdrop"></div><div class="k-dialog k-import-dialog is-wide">
                 <div class="k-dialog-head"><h2 class="k-title">从 Eagle 导入</h2></div>
                 <div class="k-dialog-body-area" style="display:flex;min-height:0"><div class="k-dialog-body" style="flex:1"><div style="flex:none;height:${dialog}px"></div></div></div>
                 <div class="k-dialog-foot"><button class="k-btn">取消</button><button class="k-btn is-primary">开始导入</button></div>
               </div></div>`
            : ""
        }`;
    // 640×480 是最小窗口；320×240 是它放大到 200%。正文 294 px 时对话框约高 422 px，与报告问题的那张截图一样；900 px 时撑到上限。
    const cases = [
      { width: 640, height: 480, dialog: 0, count: 1 },
      { width: 640, height: 480, dialog: 294, count: 1 },
      { width: 640, height: 480, dialog: 900, count: 1 },
      { width: 640, height: 480, dialog: 900, count: 3 },
      { width: 640, height: 480, dialog: 900, count: 3, expanded: true },
      { width: 320, height: 240, dialog: 900, count: 1 },
    ];
    const attribute = (html) => html.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    const markup = cases
      .map(
        (entry) =>
          `<iframe style="border:0;width:${entry.width}px;height:${entry.height}px" srcdoc="${attribute(page(entry))}"></iframe>`,
      )
      .join("");
    const measure = () =>
      [...document.querySelectorAll("iframe")].map(({ contentWindow, contentDocument: doc }) => {
        const box = (element) => {
          const { left, top, right, bottom } = element.getBoundingClientRect();
          return { left, top, right, bottom };
        };
        const centre = (element) => {
          const { left, top, right, bottom } = box(element);
          return doc.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        };
        const action = doc.querySelector(".k-toast[data-front] .k-toast-action");
        const foot = doc.querySelector(".k-dialog-foot");
        const buttons = foot ? [...foot.children] : [];
        return {
          viewport: [contentWindow.innerWidth, contentWindow.innerHeight],
          toasts: [...doc.querySelectorAll(".k-toast")].map(box),
          dialog: foot && box(foot.parentElement),
          foot: foot && box(foot),
          buttons: buttons.map(box),
          toastHit: centre(action) === action,
          buttonHits: buttons.map((button) => centre(button) === button),
        };
      });
    const drawn = await render(markup, measure);
    expect(drawn.map(({ viewport }) => viewport)).toEqual(cases.map(({ width, height }) => [width, height]));
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

    // 没有对话框时停在图片墙量出的右下角；这个位置正压着对话框的主按钮，所以下面的零重叠不是碰巧。
    const [resting, reported] = drawn;
    expect(resting.toasts[0].right).toBeCloseTo(640 - 24, 0);
    expect(resting.toasts[0].bottom).toBeCloseTo(480 - 76, 0);
    expect(overlaps(resting.toasts[0], reported.buttons[1])).toBe(true);

    for (const [index, { viewport, toasts: cards, dialog, foot, toastHit, buttonHits }] of drawn.entries()) {
      if (!dialog) continue;
      const label = JSON.stringify(cases[index]);
      expect(cards[0].top, label).toBeCloseTo(12, 0);
      expect((cards[0].left + cards[0].right) / 2, label).toBeCloseTo(viewport[0] / 2, 0);
      expect(overlaps(cards[0], dialog), label).toBe(true);
      expect(toastHit, label).toBe(true);
      expect(buttonHits, label).toEqual([true, true]);
      for (const card of cards) {
        expect(card.top, label).toBeGreaterThanOrEqual(0);
        expect(overlaps(card, foot), label).toBe(false);
      }
    }
    // 后面的几条往下露边 8 px，展开时逐条往下排，隔 8 px。
    const [stacked, fanned] = [drawn[3].toasts, drawn[4].toasts];
    expect(stacked[1].bottom - stacked[0].bottom).toBeCloseTo(8, 0);
    expect(stacked[2].bottom - stacked[1].bottom).toBeCloseTo(8, 0);
    expect(fanned[1].top - fanned[0].bottom).toBeCloseTo(8, 0);
    expect(fanned[2].top - fanned[1].bottom).toBeCloseTo(8, 0);
  });
});
