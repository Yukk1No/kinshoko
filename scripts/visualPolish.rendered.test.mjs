import { describe, expect, it } from "vitest";
import enWorkspace from "../src/i18n/locales/en/workspace";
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
