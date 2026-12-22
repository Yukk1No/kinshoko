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
      document.fonts.ready.then(() => {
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
    expect(zh).toEqual(["选中图片后，", "这里显示它的标签与出处"]);
    expect(zhNarrow).toEqual(zh);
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
        <div class="k-toast" id="toast" style="left:0;top:0;right:auto;bottom:auto;width:320px;height:160px;transform:none"></div>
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
});
