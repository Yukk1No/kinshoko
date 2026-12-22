// 共享 Picker 驱动的单元测试：node --test e2e/lib/picker.test.mjs
// npm run check 与 CI 的前端测试经 scripts/e2e-picker.test.mjs 跑到这一份。
// 页面换成 jsdom 里按 PickerField、PickerPopover、DialogShell 的结构搭的小界面，注入脚本与真机跑的是同一份。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createDriver } from "./driver.mjs";
import {
  createPicker,
  IMPORT_DIALOGS,
  importInto,
  NOT_DRIVERS,
  staleDrivers,
  UNASSIGNED,
  withoutPaths,
} from "./picker.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** 搭一个弹窗：fields 是 { 标签: { value, disabled, items: [{ id, name, tip, detail, disabled, late }] } }。 */
function page({ title = "导入图片", fields, hiddenCopy = false }) {
  const { window } = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  const { document } = window;
  // jsdom 不排版：有 data-gone 的当作看不见。
  window.Element.prototype.getClientRects = function () {
    return this.closest("[data-gone]") ? [] : [{}];
  };
  const make = (tag, attributes = {}, parent = document.body) => {
    const el = parent.appendChild(document.createElement(tag));
    for (const [name, value] of Object.entries(attributes)) if (value !== undefined) el.setAttribute(name, value);
    return el;
  };
  const clicks = [];
  const dialog = (gone) => {
    const box = make("div", { role: "dialog", class: "k-dialog", "aria-labelledby": gone ? "old" : "title" });
    if (gone) box.setAttribute("data-gone", "");
    make("h2", { id: gone ? "old" : "title" }, make("div", { class: "k-dialog-head" }, box)).textContent = title;
    return box;
  };
  const build = (box, live) => {
    for (const [label, field] of Object.entries(fields)) {
      const button = make(
        "button",
        {
          role: "combobox",
          class: "k-select",
          "aria-label": label,
          "aria-haspopup": "listbox",
          "aria-expanded": "false",
          title: field.items[0]?.tip,
          "data-value": live ? field.value : "stale",
        },
        box,
      );
      button.disabled = !!field.disabled;
      let popup = null;
      const close = () => {
        popup?.remove();
        popup = null;
        button.setAttribute("aria-expanded", "false");
      };
      button.addEventListener("click", () => {
        clicks.push(label);
        if (popup) return close();
        button.setAttribute("aria-expanded", "true");
        popup = make("div", { class: "k-popup k-picker", role: "dialog", "aria-label": label });
        // 查找框也是 combobox，不能被当成字段。
        make("input", { role: "combobox", "aria-label": label }, popup);
        const list = make("div", { role: "listbox", "aria-label": label }, popup);
        const row = (item, index) => {
          const option = make(
            "div",
            {
              role: "option",
              "data-value": item.id,
              "data-index": String(index),
              "aria-selected": String(item.id === button.getAttribute("data-value")),
              "aria-disabled": item.disabled ? "true" : undefined,
              title: item.tip,
            },
            list,
          );
          make("span", { class: "k-name k-picker-name" }, option).textContent = item.name;
          if (item.detail) make("span", { class: "k-name k-picker-detail" }, option).textContent = item.detail;
          option.addEventListener("click", () => {
            clicks.push(item.id);
            if (item.disabled) return;
            button.setAttribute("data-value", item.id);
            field.onChoose?.(item.id);
            close();
          });
        };
        field.items.forEach((item, index) =>
          item.late ? setTimeout(() => popup && row(item, index), item.late) : row(item, index),
        );
      });
    }
  };
  if (hiddenCopy) build(dialog(true), false);
  build(dialog(false), true);
  return { window, document, clicks };
}

function pickerOn({ window }, { click = (el) => el.click(), timeout = 120 } = {}) {
  const { until } = createDriver({ driverUrl: "http://127.0.0.1:0", untilTimeout: timeout, every: 5 });
  const exec = async (script, args = []) => window.eval(`(function () { ${script}\n})`)(...args);
  return createPicker({ exec, until, click: async (el) => click(el) });
}

const LIBRARIES = [
  { id: "a", name: "同名图库", tip: "D:\\个人\\画集\\A", detail: "…\\画集\\A" },
  { id: "b", name: "同名图库", tip: "D:\\个人\\画集\\B", detail: "…\\画集\\B" },
  { id: "c", name: "移动硬盘", tip: "E:\\私人\\C", disabled: true },
];
const FOLDERS = [
  { id: UNASSIGNED, name: "未归类" },
  { id: "f1", name: "人物" },
];
const importPage = (library = "a", folder = UNASSIGNED, more = {}) =>
  page({
    fields: { 放到图库: { value: library, items: LIBRARIES }, 文件夹: { value: folder, items: FOLDERS } },
    ...more,
  });

test("读字段的 id：只看看得见的那个弹窗，不把名单里的查找框当字段", async () => {
  const picker = pickerOn(importPage("a", UNASSIGNED, { hiddenCopy: true }));
  assert.equal(await picker.value("导入图片", "放到图库"), "a");
  assert.equal(await picker.value(IMPORT_DIALOGS, "文件夹"), UNASSIGNED);
});

test("按 id 选：同名图库分得清，选完名单收起、字段回读是新的 id", async () => {
  const view = importPage();
  const picker = pickerOn(view);
  assert.equal(await picker.choose("导入图片", "放到图库", "b"), true);
  assert.equal(await picker.value("导入图片", "放到图库"), "b");
  assert.deepEqual(view.clicks, ["放到图库", "b"]);
  assert.equal(view.document.querySelector(".k-picker"), null);
});

test("已经是要的 id 时不点", async () => {
  const view = importPage();
  assert.equal(await pickerOn(view).choose("导入图片", "放到图库", "a"), false);
  assert.deepEqual(view.clicks, []);
});

test("未归类的 id 带 NUL，照样能选中", async () => {
  const view = importPage("a", "f1");
  const picker = pickerOn(view);
  assert.equal(await picker.choose("导入图片", "文件夹", UNASSIGNED), true);
  assert.equal(await picker.value("导入图片", "文件夹"), UNASSIGNED);
  assert.equal(view.clicks.at(-1).charCodeAt(0), 0);
});

test("名单读得慢时等到那一行出现", async () => {
  const view = page({
    fields: { 放到图库: { value: "a", items: [LIBRARIES[0], { ...LIBRARIES[1], late: 40 }] } },
  });
  assert.equal(await pickerOn(view, { timeout: 1000 }).choose("导入图片", "放到图库", "b"), true);
});

test("点击时元素刚好换掉：重新找同一个 id 再点；别的错误照常抛出", async () => {
  let failed = 0;
  const flaky = (el) => {
    if (el.getAttribute("role") === "option" && failed++ === 0) throw new Error("stale element reference");
    el.click();
  };
  assert.equal(await pickerOn(importPage(), { click: flaky }).choose("导入图片", "放到图库", "b"), true);
  const broken = (el) => {
    if (el.getAttribute("role") === "option") throw new Error("element click intercepted");
    el.click();
  };
  await assert.rejects(
    pickerOn(importPage(), { click: broken }).choose("导入图片", "放到图库", "b"),
    /element click intercepted/,
  );
});

test("选不到时说明现在有什么，不带磁盘路径", async () => {
  const picker = pickerOn(importPage());
  await assert.rejects(picker.choose("导入图片", "放到图库", "gone"), (error) => {
    assert.match(error.message, /等候选 "gone"（导入图片 · 放到图库）/);
    assert.match(error.message, /弹窗：导入图片。字段“放到图库”= "a"，已展开。候选 3 项/);
    assert.match(error.message, /"a" 同名图库（已选）；"b" 同名图库；"c" 移动硬盘（不可用）/);
    assert.doesNotMatch(error.message, /个人|私人|画集|[A-Z]:\\/);
    return true;
  });
});

test("不可用的候选不点，字段不可用或弹窗不对时超时说明", async () => {
  const view = importPage();
  await assert.rejects(pickerOn(view).choose("导入图片", "放到图库", "c"), /"c" 移动硬盘（不可用）/);
  assert.deepEqual(view.clicks, ["放到图库"]);
  const locked = page({ fields: { 放到图库: { value: "a", disabled: true, items: LIBRARIES } } });
  await assert.rejects(
    pickerOn(locked).choose("导入图片", "放到图库", "b"),
    /字段“放到图库”= "a"，不可用。名单没有打开/,
  );
  await assert.rejects(pickerOn(importPage()).value("收藏截图", "图库"), /没有看见字段“图库”/);
});

test("路径按写法去掉，网址与普通文字留着", () => {
  assert.equal(withoutPaths("读不到 C:\\Users\\某人\\图 库"), "读不到 <路径>");
  assert.equal(withoutPaths("\\\\nas\\share\\图，/Users/me/a"), "<路径>");
  assert.equal(withoutPaths("在 /home/me/a"), "在 <路径>");
  assert.equal(withoutPaths("http://127.0.0.1:4444/session 图库 / 人物"), "http://127.0.0.1:4444/session 图库 / 人物");
});

test("导入：预填对了一次都不点；不对就换图库再定文件夹，并交回预填值", async () => {
  const right = importPage("b");
  assert.equal(await importInto(pickerOn(right), "b"), "b");
  assert.deepEqual(right.clicks, []);
  const wrong = importPage("a");
  assert.equal(await importInto(pickerOn(wrong), "b", "f1"), "a");
  assert.deepEqual(wrong.clicks, ["放到图库", "b", "文件夹", "f1"]);
});

test("导入：预填还没出来时等它，一直没有就失败", async () => {
  const slow = importPage("");
  setTimeout(() => slow.document.querySelector("[data-value='']").setAttribute("data-value", "a"), 40);
  assert.equal(await importInto(pickerOn(slow, { timeout: 1000 }), "a"), "a");
  await assert.rejects(importInto(pickerOn(importPage("")), "a"), /等字段预填好/);
});

test("旧写法都认得出", () => {
  const rules = (source) => staleDrivers(source).map((hit) => hit.rule);
  const bad = {
    "const x = `${prefix}//label[span]//select`;": ["native-select"],
    "document.querySelectorAll('.k-import-dialog select')": ["native-select"],
    "exec(`return !!${librarySelect}?.options[1]`)": ["option-index"],
    "s.selectedIndex = 1;": ["option-index"],
    "[...s.options].some((o) => o.value === id)": ["option-index"],
    "find(\"//*[@role='listbox']/*[@role='option'][2]\")": ["option-index"],
    "document.querySelector('[role=option][data-index=\"0\"]')": ["option-index"],
    "exec(`const s=${librarySelect};s.value=id;s.dispatchEvent(new Event('change',{bubbles:true}));`)": [
      "simulated-change",
    ],
    "exec(\"return !!document.querySelector('.pin canvas')\")": ["web-pin"],
  };
  for (const [source, expected] of Object.entries(bad)) assert.deepEqual(rules(source), expected, source);
  assert.equal(staleDrivers("\n\nfind('//select')")[0].line, 3);
});

test("合法的写法放行", () => {
  const good = [
    "// 以前用 .k-import-dialog select 选图库",
    "s.value = '420'; s.dispatchEvent(new Event('input', { bubbles: true }));",
    "document.querySelector('.density input').dispatchEvent(new Event('change', { bubbles: true }));",
    "find(\"//input[@aria-label='查找图库']\")",
    "`//*[@role='option' and @data-value='${id}']`",
    "await picker.choose(dialog, '放到图库', id);",
    "const { options } = task; run(options.timeout);",
    "until('reference selected', ready)",
  ];
  for (const source of good) assert.deepEqual(staleDrivers(source), [], source);
});

test("e2e 与 scripts/perf 里在用的驱动没有旧写法", () => {
  const files = ["e2e", "e2e/lib", "scripts/perf"]
    .flatMap((dir) => readdirSync(join(ROOT, dir)).map((name) => `${dir}/${name}`))
    .filter((file) => file.endsWith(".mjs") && !NOT_DRIVERS.includes(file));
  assert.ok(files.includes("e2e/save-destination.helpers.mjs") && files.includes("scripts/perf/capture-timing.mjs"));
  const found = files.flatMap((file) =>
    staleDrivers(readFileSync(join(ROOT, file), "utf8")).map((hit) => `${file}:${hit.line} ${hit.rule} ${hit.snippet}`),
  );
  assert.deepEqual(found, [], "改用 e2e/lib/picker.mjs 的 createPicker");
});
