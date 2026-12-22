import { describe, expect, it } from "vitest";
import {
  cssDecls,
  duplicateTokens,
  hardFocus,
  hardRadii,
  hardShadows,
  inlineStyles,
  jsxTree,
  Layers,
  menuKeycaps,
  menuScrolls,
  menuStructure,
  nativeControls,
  rawColours,
  repoFiles,
  settingsWindows,
  settle,
  silentFocus,
  splitTop,
  tokenOverrides,
  usages,
} from "./popupWizard.scan";

// 扫描模块自己的正反样例：每条规则给出该拦的最小写法和该放行的写法。
const css = (text: string, file = "a.css") => cssDecls(file, text);
const tsx = (body: string) => jsxTree({ "a.tsx": `export function Page({ on }) { return <>${body}</>; }` });
const props = (hits: { prop: string }[]) => hits.map((hit) => hit.prop);
const scopes = (hits: { scope: string }[]) => hits.map((hit) => hit.scope);

describe("例外按位置登记", () => {
  const hit = (line: number) => ({ file: "a.css", line, scope: ".a", prop: "color", value: "#fff" });
  const known = { file: "a.css", scope: ".a", prop: "color", reason: "示例" };

  it("登记的数量内放行，不看行号", () => {
    expect(settle([hit(3)], [known])).toEqual({ fresh: [], stale: [] });
    expect(settle([hit(90)], [known])).toEqual({ fresh: [], stale: [] });
  });

  it("同一文件里再多一处就失败，报出每处的行号", () => {
    expect(settle([hit(3), hit(8)], [known]).fresh).toEqual([
      "a.css:3 .a { color: #fff }",
      "a.css:8 .a { color: #fff }",
    ]);
  });

  it("改掉之后还留着的登记也失败", () => {
    expect(settle([], [known]).stale).toEqual(["a.css | .a | color (0/1)"]);
    expect(settle([hit(3)], [{ ...known, count: 2 }]).stale).toEqual(["a.css | .a | color (1/2)"]);
  });

  it("glob 的键统一成仓库里的路径", () => {
    expect(Object.keys(repoFiles({ "./a.css": "", "../b/c.css": "" }, "src/ui"))).toEqual([
      "src/ui/a.css",
      "src/b/c.css",
    ]);
  });
});

describe("读 CSS", () => {
  it("还原嵌套与 at 规则链，去掉注释，给出行号", () => {
    const [decl] = css("@media print {\n.a, .b {\n&:hover { color: /* 旧 */ red } } }");
    expect(decl).toMatchObject({ at: "@media print", scope: ".a:hover, .b:hover", value: "red", line: 3 });
  });

  it("按最外层切开", () => {
    expect(splitTop("0 0 0 1px rgb(0, 0, 0), var(--a, 1px)", ",")).toEqual(["0 0 0 1px rgb(0, 0, 0)", "var(--a, 1px)"]);
  });
});

describe("G1 原生选择与勾选", () => {
  it("认得出各种写法", () => {
    const { elements } = tsx(`
      <select />
      <input type="checkbox" />
      <input type={"radio"} />
      <input {...{ type: "checkbox" }} />
      {createElement("select")}
      {React.createElement("input", { type: "radio" })}
      <input type={on ? "checkbox" : "text"} />`);
    expect(props(nativeControls(elements)).sort()).toEqual([
      "input[type=checkbox]",
      "input[type=checkbox]",
      "input[type=checkbox]",
      "input[type=radio]",
      "input[type=radio]",
      "select",
      "select",
    ]);
  });

  it("标签别名与算不出的类型也报", () => {
    const { elements } = jsxTree({
      "a.tsx": `const Tag = "select"; export function Page({ kind }) { return <><Tag /><input type={kind} /></>; }`,
    });
    expect(props(nativeControls(elements))).toEqual(["select", "input[type]"]);
  });

  it("放行共用件、文字输入、注释与选择器字符串", () => {
    const { elements } = tsx(`
      {/* <select> 换成 Select */}
      <Select /><Combobox /><input /><input type="search" />
      <div title="<select>" ref={(e) => e?.querySelector("select, input[type=checkbox]")} />`);
    expect(nativeControls(elements)).toEqual([]);
    expect(usages(elements, "Select")).toHaveLength(1);
  });
});

describe("G2 纸面、颜色、阴影与圆角", () => {
  it("同一个选择器里定义两次的令牌，跨文件也算；换了主题或 at 规则的不算", () => {
    const one = css(":root { --well: 1px; --well: 2px }");
    expect(props(duplicateTokens(one))).toEqual(["--well"]);
    expect(duplicateTokens([...css(":root { --a: 1px }"), ...css(":root { --a: 2px }", "b.css")])).toHaveLength(1);
    expect(
      duplicateTokens(
        css(":root { --a: 1px } :root[data-theme='dark'] { --a: 2px } @media print { :root { --a: 3px } }"),
      ),
    ).toEqual([]);
  });

  it("局部改写令牌", () => {
    const tokens = new Set(["--paper-1"]);
    expect(tokenOverrides(css(".a { --paper-1: var(--surface) }"), tokens)).toHaveLength(1);
    expect(tokenOverrides(css(".a { --local: var(--paper-1); background: var(--paper-1) }"), tokens)).toEqual([]);
  });

  it("各种颜色函数、渐变、混色里的色值与私有变量", () => {
    const bad = [
      "color: #fff",
      "box-shadow: 0 1px 4px rgb(0 0 0 / 0.12)",
      "background: linear-gradient(oklch(0.9 0 0), transparent)",
      "background: color-mix(in srgb, var(--ink) 8%, white)",
      "--mine: hsl(0 0% 50%)",
    ];
    for (const decl of bad) expect(rawColours(css(`.a { ${decl} }`)), decl).toHaveLength(1);
    const good = [
      "color: var(--ink)",
      "background: color-mix(in srgb, var(--ink) 8%, transparent)",
      "background: url(#fff)",
      "color: CanvasText",
      "white-space: nowrap",
      "fill: currentColor",
      "color: var(--red)",
    ];
    for (const decl of good) expect(rawColours(css(`.a { ${decl} }`)), decl).toEqual([]);
  });

  it("圆角的数值、单角长写与经私有变量绕写", () => {
    const bad = [
      "border-radius: 14px",
      "border-top-left-radius: 6px",
      "border-radius: var(--r) 0.5rem 0 0",
      "border-radius: var(--none, 8px)",
      "--mine: 9px; border-radius: var(--mine)",
    ];
    for (const decl of bad) expect(hardRadii(css(`.a { ${decl} }`)), decl).toHaveLength(1);
    const good = [
      "border-radius: var(--r-ctl)",
      "border-radius: 50%",
      "border-radius: 0 0 var(--r) var(--r)",
      "border-radius: calc(var(--r) - 4px)",
      "border-radius: inherit",
      "--mine: var(--r); border-radius: var(--mine)",
    ];
    for (const decl of good) expect(hardRadii(css(`.a { ${decl} }`)), decl).toEqual([]);
  });

  it("自己写几何的投影；令牌与一圈描边放行", () => {
    expect(hardShadows(css(".a { box-shadow: var(--shadow-float), 0 2px 8px var(--ink) }"))).toHaveLength(1);
    expect(hardShadows(css(".a { filter: drop-shadow(0 1px 2px var(--ink)) }"))).toHaveLength(1);
    expect(
      hardShadows(css(".a { box-shadow: 0 0 0 1px var(--line), var(--shadow-float) } .b { box-shadow: none }")),
    ).toEqual([]);
  });

  it("行内样式与动效里的也看", () => {
    const { elements } = jsxTree({
      "a.tsx": `const base = { boxShadow: "0 1px 4px #000" };
        export function Page() { return <><i style={{ ...base, borderRadius: 14 }} /><m.i animate={{ "--paper-1": "#fff" }} /></>; }`,
    });
    const styles = inlineStyles(elements);
    expect(hardRadii(styles).map((d) => d.value)).toEqual(["14px"]);
    expect(props(rawColours(styles)).sort()).toEqual(["--paper-1", "box-shadow"]);
    expect(props(tokenOverrides(styles, new Set(["--paper-1"])))).toEqual(["--paper-1"]);
  });
});

describe("G3 焦点", () => {
  it("分开写的描边、内圈与强调色光晕", () => {
    const bad = [
      ".a:focus-visible { outline: 2px solid var(--ink) }",
      ".a:focus-visible { outline-color: var(--ink) }",
      ".a:focus-within { outline-width: 2px }",
      ".a[data-focus] { box-shadow: inset 0 0 0 1px var(--line) }",
      ".a { &:focus { box-shadow: 0 0 0 3px var(--accent-soft) } }",
    ];
    for (const text of bad) expect(hardFocus(css(text)), text).toHaveLength(1);
    const good = [
      ".a:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-inset) }",
      ".a:focus-within { box-shadow: var(--well-focus) }",
      ".a:hover:not(:focus) { box-shadow: 0 0 0 1px var(--line) }",
      ".a[aria-selected='true'] { outline: 3px solid var(--accent-strong) }",
      "@media (forced-colors: active) { .a:focus-visible { outline: 2px solid Highlight } }",
    ];
    for (const text of good) expect(hardFocus(css(text)), text).toEqual([]);
  });

  it("清掉描边要有替代：同一控件、里面一层或父级；都没有就报", () => {
    expect(scopes(silentFocus(css(".a:focus-visible { outline: 0 }")))).toEqual([".a:focus-visible"]);
    expect(
      scopes(silentFocus(css(".a, .b { outline-width: 0 } .b:focus-visible { outline: var(--focus-ring) }"))),
    ).toEqual([".a"]);
    const linked = [
      ".a { outline: none } .a:focus-visible { outline: var(--focus-ring) }",
      ".a:focus-visible { outline: 0 } .a:focus-visible > .face { outline: var(--focus-ring) }",
      ".well input { outline: 0 } .well:focus-within { box-shadow: var(--well-focus) }",
      ".card button { outline: 0 } .card:has(button:focus-visible) { outline: var(--focus-ring) }",
    ];
    for (const text of linked) expect(silentFocus(css(text)), text).toEqual([]);
    // 父级自己的焦点样式帮不了里面的控件。
    expect(
      silentFocus(css(".row button { outline: 0 } .row:focus-visible { outline: var(--focus-ring) }")),
    ).toHaveLength(1);
  });
});

describe("G4 容器层次", () => {
  const FRAMES = `
    .k-dialog { box-shadow: var(--dialog-edge) }
    .list { border: 1px solid var(--line) }
    .part { box-shadow: inset 0 0 0 0.5px var(--line) }
    .card::after { inset: 0; border: 1px solid var(--line) }
    .rule { border-top: 1px solid var(--line) }
    .clear { border: 1px solid transparent }
    .k-tray { background: var(--paper-1) }
    .below .k-tray { background: none }
    :root { --dialog-edge: 0 0 0 1px var(--line), 0 8px 24px var(--ink) }`;
  const triples = (body: string) => new Layers(css(FRAMES), tsx(body)).tripleFrames();
  const trays = (body: string) => new Layers(css(FRAMES), tsx(body)).nestedTrays();

  it("带框对话框里的名单、分区、卡：三层起报，四层两处都报", () => {
    expect(
      triples(
        `<div className="k-dialog"><ul className="list"><li className="part"><p className="card" /></li></ul></div>`,
      ),
    ).toHaveLength(2);
    expect(triples(`<ul className="list"><li className="part"><p className="card" /></li></ul>`)).toHaveLength(1);
  });

  it("单边的线、透明的框、控件自己的边与并排的两组不算一层", () => {
    expect(triples(`<ul className="list"><li className="part"><p className="rule" /></li></ul>`)).toEqual([]);
    expect(triples(`<ul className="list"><li className="part"><p className="clear" /></li></ul>`)).toEqual([]);
    expect(triples(`<ul className="list"><li className="part"><button className="card" /></li></ul>`)).toEqual([]);
    expect(triples(`<ul className="list"><p className="part" /><p className="card" /></ul>`)).toEqual([]);
  });

  it("设置窗的桌面和两张纸是底；纸里再套三层照样报，别的对话框换步骤的那层不算纸", () => {
    const styles = css(`${FRAMES} .k-settings-dialog, .k-dialog-swap { box-shadow: var(--dialog-edge) }`);
    const inside = (outer: string, body: string) =>
      new Layers(
        styles,
        tsx(
          `<div className="${outer}"><div className="k-set-body"><div className="k-dialog-swap">${body}</div></div></div>`,
        ),
      ).tripleFrames();
    const two = `<ul className="list"><li className="part" /></ul>`;
    const three = `<ul className="list"><li className="part"><p className="card" /></li></ul>`;
    expect(inside("k-settings-dialog", two)).toEqual([]);
    expect(inside("k-settings-dialog", three)).toHaveLength(1);
    const plain = `<div className="k-dialog"><div className="k-dialog-swap"><ul className="list" /></div></div>`;
    expect(new Layers(styles, tsx(plain)).tripleFrames()).toHaveLength(1);
  });

  it("跟着组件画出来的层走；渲染到别处的浮层另算", () => {
    const tree = jsxTree({
      "a.tsx": `export function Frame({ children, below }) {
          return <div className="k-dialog"><ul className="list">{children}</ul><footer>{below}</footer></div>;
        }
        export function Inner() { return <p className="card" />; }
        export function Page() {
          return <Frame below={<b className="part" />}><li className="part"><Inner /></li></Frame>;
        }
        export function Apart() {
          return <Frame><li><Menu.Portal><p className="card" /></Menu.Portal></li></Frame>;
        }`,
    });
    const hits = new Layers(css(FRAMES), tree).tripleFrames();
    expect(hits.map((hit) => hit.scope).sort()).toEqual(["Inner", "Page"]);
  });

  it("托盘里再放一块有底或有框的分组；行下方透明的名单放行", () => {
    expect(trays(`<div className="k-tray"><div className="k-tray" /></div>`)).toHaveLength(1);
    expect(trays(`<div className="k-tray"><div className="below"><div className="k-tray" /></div></div>`)).toEqual([]);
    expect(trays(`<div className="k-tray" /><div className="k-tray" />`)).toEqual([]);
  });
});

describe("G5 菜单", () => {
  it("快捷键画成键帽，任何后代写法与状态都报", () => {
    const bad = [
      ".feature [data-k-level] kbd::before { border: 1px solid var(--line) }",
      ".k-item:hover .k-kbd { background: var(--hover) }",
      ".k-kbd { border-radius: var(--r-xs) }",
      "[data-k-level] .k-key { box-shadow: inset 0 0 0 1px var(--line) }",
    ];
    for (const text of bad) expect(menuKeycaps(css(text)), text).toHaveLength(1);
    const good = [
      ".k-kbd { background: none; border: 0; color: var(--ink-2) }",
      ".k-key { border-radius: var(--r-xs); background: var(--surface) }",
      "kbd { font-family: inherit }",
      ".k-kbd-list { border: 1px solid var(--line) }",
    ];
    for (const text of good) expect(menuKeycaps(css(text)), text).toEqual([]);
  });

  it("菜单能竖着滚就报，两个值的简写与逻辑属性也算", () => {
    for (const value of ["overflow: hidden auto", "overflow-y: scroll", "overflow-block: auto", "overflow: auto"])
      expect(menuScrolls(css(`[data-k-level] { ${value} }`)), value).toHaveLength(1);
    expect(menuScrolls(css("[data-k-level] { overflow: hidden } .k-picker { overflow-y: auto }"))).toEqual([]);
    expect(menuScrolls(css("[data-k-level] { overflow: auto hidden }"))).toEqual([]);
  });

  it("菜单里的滚动区、行尾的禁用原因、图标混排", () => {
    const { elements } = tsx(`
      <MenuPopup>
        <ScrollArea />
        <MenuItem icon={<A />} disabled>改名<span className="k-item-meta">图库没有连接</span></MenuItem>
        <MenuRadioItem>全部</MenuRadioItem>
      </MenuPopup>`);
    expect(props(menuStructure(elements)).sort()).toEqual(["menu-icon", "menu-reason", "menu-scroll"]);
  });

  it("都带图标、都不带图标、各层分开算，Picker 的滚动区放行", () => {
    const { elements } = tsx(`
      <MenuPopup>
        <MenuItem icon={<A />} disabled reason="图库没有连接">改名</MenuItem>
        <MenuSubmenu icon={<A />}><MenuRadioItem>全部</MenuRadioItem><MenuRadioItem>一部分</MenuRadioItem></MenuSubmenu>
      </MenuPopup>
      <PickerPopover><ScrollArea lane="menu" /></PickerPopover>`);
    expect(menuStructure(elements)).toEqual([]);
  });
});

describe("G6 设置里不另开大窗口", () => {
  it("设置行里直接打开别的窗口、把打开窗口的回调交给设置窗", () => {
    const { elements } = tsx(`
      <MainSettingsDialog onOpenChange={set} onOpenWizard={() => show()} />
      <SettingsRow><button onClick={openReport} /></SettingsRow>`);
    expect(settingsWindows(elements)).toHaveLength(2);
  });

  it("同窗换页与设置之外的入口放行", () => {
    const { elements } = tsx(`
      <SettingsRow><button onClick={showSubpage} /></SettingsRow>
      <button onClick={openReport} />`);
    expect(settingsWindows(elements)).toEqual([]);
  });
});
