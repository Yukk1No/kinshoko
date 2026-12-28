import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { Rail } from "./Rail";
import { CaptureHistoryPanel } from "../desktop/CaptureHistoryPanel";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { GroupSummary } from "../bindings/GroupSummary";
import { sealBookSVG } from "./sealbook";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import { cssRule } from "../ui/cssRule";
import railCss from "./rail.css?raw";

const group = (id: string): GroupSummary => ({
  id,
  name: id,
  memberCount: 0,
  libraryIds: [],
  createdAt: 0,
  updatedAt: 0,
  problem: null,
});
const capture = (id: string): CaptureEntry => ({
  id,
  width: 1,
  height: 1,
  createdAt: 0,
  pinned: false,
  collected: [],
  collectionState: "uncollected",
});

function backend(groups: GroupSummary[], captures: CaptureEntry[]) {
  return fakeBackend.typed({ reference_groups: groups, capture_history: captures });
}

afterEach(async () => {
  // 卸载时异步取消事件订阅，等它完成再撤掉模拟。
});

/** 与 innerHTML 同样序列化，便于比较。 */
const drawn = (markup: string) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.innerHTML = markup;
  return svg.innerHTML;
};

const rail = (safeMode: boolean) =>
  render(
    <Rail section="browse" safeMode={safeMode} onSection={() => {}} onSafeMode={() => {}} onSettings={() => {}} />,
  );

describe("图标轨", () => {
  it("四个导航入口共用中段滚动区，品牌与安全模式、设置固定在外面", () => {
    backend([], []);
    render(
      <Rail
        section="subscriptions"
        subscriptions={{ newCount: 1 }}
        safeMode
        onSection={() => {}}
        onSafeMode={() => {}}
        onSettings={() => {}}
      />,
    );
    const nav = screen.getByRole("navigation");
    const items = nav.querySelector(".k-scroll > .rail-items[data-k-scroll-viewport]");
    expect(items?.querySelectorAll("button[data-section]")).toHaveLength(4);
    expect(nav.querySelector(':scope > .brand[data-tauri-drag-region="deep"] svg')).toBeTruthy();
    expect(nav.querySelector(".rail-nav + .rail-drag[data-tauri-drag-region] + .rail-foot")).toBeTruthy();
    expect(nav.querySelector("[data-tauri-drag-region] button")).toBeNull();
    expect(cssRule(railCss, ".brand")).toMatchObject({ width: "100%", height: "44px", flex: "none" });
    expect(cssRule(railCss, ".rail-drag")).toMatchObject({ width: "100%", flex: "1 0 0" });
    const foot = nav.querySelector(":scope > .rail-foot");
    for (const name of ["安全模式：开启", "设置"])
      expect(foot?.contains(screen.getByRole("button", { name }))).toBe(true);
    const selected = screen.getByRole("button", { current: "page" });
    Object.defineProperties(selected, { offsetTop: { value: 106 }, offsetHeight: { value: 32 } });
    act(() => resize(selected));
    const indicator = items?.querySelector<HTMLElement>(".rail-indicator");
    expect(indicator?.style.transform).toBe("translateY(114px)");
    expect(indicator?.style.height).toBe("16px");
  });

  it("矮窗收紧品牌、按钮与间距，只让导航滚动区收缩", () => {
    const compact = railCss.split("@media (max-height: 340px) {")[1] ?? "";
    expect(cssRule(railCss, ".rail-btn")).toMatchObject({ flex: "none", height: "var(--h-lg)" });
    expect(cssRule(railCss, ".rail-foot").flex).toBe("none");
    expect(cssRule(railCss, ".rail-nav")).toMatchObject({ width: "100%", flex: "0 1 auto" });
    expect(cssRule(compact, ".rail")["padding-block"]).toBe("4px");
    expect(cssRule(compact, ".rail .brand")).toMatchObject({ height: "var(--h)", "padding-top": "0" });
    expect(cssRule(compact, ".rail-btn")).toMatchObject({ width: "var(--h)", height: "var(--h)" });
    expect(cssRule(compact, ":is(.rail-items, .rail-foot)").gap).toBe("2px");
  });

  it("封印书画的是原型的第五轮 A1 圆锁（合上为开启，翻开为关闭）", () => {
    backend([], []);
    rail(true);
    const sealed = screen.getByRole("button", { name: "安全模式：开启" });
    expect(sealed.getAttribute("aria-pressed")).toBe("true");
    expect(sealed.querySelector("svg")!.innerHTML).toBe(drawn(sealBookSVG(0)));
    cleanup();
    rail(false);
    const open = screen.getByRole("button", { name: "安全模式：关闭" });
    expect(open.querySelector("svg")!.innerHTML).toBe(drawn(sealBookSVG(1)));
  });

  it("参考组与截图显示深色数字角标，没有时不显示", async () => {
    backend([group("g1"), group("g2")], [capture("c1"), capture("c2"), capture("c3")]);
    rail(false);
    await waitFor(() => expect(within(screen.getByRole("button", { name: "参考组" })).getByText("2")).toBeTruthy());
    expect(within(screen.getByRole("button", { name: "截图" })).getByText("3").className).toContain("k-badge");
    expect(screen.getByRole("button", { name: "图片与文件夹" }).querySelector(".k-badge")).toBeNull();
  });

  it("图标轨与截图面板共用同一份截图历史镜像（#778）", async () => {
    const fake = backend([], []);
    render(
      <>
        <Rail section="browse" safeMode={false} onSection={() => {}} onSafeMode={() => {}} onSettings={() => {}} />
        <CaptureHistoryPanel />
      </>,
    );

    await screen.findByText("还没有记录");

    expect(fake.calls("capture_history")).toHaveLength(1);
    expect(fake.calls("reference_groups")).toHaveLength(1);
  });

  it("选中项只用 aria-current 与 aria-expanded，不同时声明 aria-pressed", () => {
    backend([], []);
    rail(false);
    const current = screen.getByRole("button", { name: "图片与文件夹" });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.getAttribute("aria-expanded")).toBe("true");
    expect(current.hasAttribute("aria-pressed")).toBe(false);
  });

  it("参考组用拼贴板、截图用取景框：不用三层叠片（绘画软件里是图层）和时钟", () => {
    backend([], []);
    rail(false);
    expect(
      screen.getByRole("button", { name: "参考组" }).querySelector("svg.kubai-icon-layout-dashboard"),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "截图" }).querySelector("svg.rail-ic-captures .view-frame"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "设置" }).querySelector("svg.kubai-icon-settings")).not.toBeNull();
  });

  it("图标轨样式不碰 Kubai 图标内部：库在 transform 属性里自带轴心，再叠一层 transform-origin 齿轮会甩到右边", () => {
    backend([], []);
    rail(false);
    const inside = [...document.querySelectorAll(".rail svg.kubai-icon *")];
    expect(inside.length).toBeGreaterThan(0);
    // 悬停、焦点、按下都算上：去掉状态伪类后再比对。
    const anyState = (selector: string) =>
      selector.replace(/:is\(\s*:hover\s*,\s*:focus-visible\s*\)|:(?:hover|focus-visible|active)(?![\w-])/g, "");
    const hits = railRules()
      .filter(({ body }) => /(?:^|[;\s])(?:transform|transform-origin|transform-box|transition)\s*:/.test(body))
      .flatMap(({ selectors }) => selectors)
      .filter((selector) => inside.some((el) => el.matches(anyState(selector))));
    expect(hits).toEqual([]);
  });
});

/** rail.css 里的每条样式规则：选择器按顶层逗号拆开。 */
function railRules() {
  return [...railCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => {
    const selectors: string[] = [];
    let depth = 0;
    let part = "";
    for (const ch of head.trim()) {
      if (ch === "," && depth === 0) {
        selectors.push(part.trim());
        part = "";
        continue;
      }
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      part += ch;
    }
    selectors.push(part.trim());
    return { selectors, body };
  });
}
