// 保存位置等字段的真实驱动：在 DialogShell 弹窗里点开 PickerField（src/ui/PickerField.tsx），
// 从弹出的 PickerPopover 名单里按 id 选一行，再回读字段的 data-value。
// 本模块不读 process.argv、不连驱动；执行脚本、等待与点击由调用方传进来，测试里换成 jsdom。

/** 文件夹字段里“未归类”那一行的 id（src/library/SaveFolderField.tsx）。含 NUL：XPath 与 CSS 选择器都写不出，只在页面脚本里按属性值比较。 */
export const UNASSIGNED = "\u0000unassigned";

/** 注入页面的查找函数，每段脚本前面都带上。只认看得见的弹窗、字段与名单。 */
const PAGE = `
const text = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
const visible = (el) => !!el && el.getClientRects().length > 0 && !el.closest("[hidden],[inert]");
const nameOf = (el) => el.getAttribute("aria-label") ??
  (el.getAttribute("aria-labelledby") ?? "").split(" ").filter(Boolean).map((id) => text(document.getElementById(id))).join(" ");
const dialogs = () => [...document.querySelectorAll("[role=dialog],[role=alertdialog]")]
  .filter((el) => visible(el) && !el.matches(".k-picker,[data-ending-style]"));
const dialogOf = (names) => dialogs().filter((el) => names.includes(nameOf(el))).at(-1) ?? null;
const fieldOf = (names, label) => [...(dialogOf(names)?.querySelectorAll("[role=combobox][data-value]") ?? [])]
  .find((el) => visible(el) && el.getAttribute("aria-label") === label) ?? null;
const listOf = (label) => [...document.querySelectorAll(".k-picker [role=listbox]")]
  .find((el) => visible(el) && el.getAttribute("aria-label") === label) ?? null;
const optionsOf = (label) => [...(listOf(label)?.querySelectorAll("[role=option]") ?? [])];
const enabled = (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true";
`;

/** 去掉看起来像磁盘路径的内容：报错会进 CI 日志与截图旁的记录，不带个人目录。 */
export const withoutPaths = (value) =>
  String(value).replace(
    /(?:\b[A-Za-z]:[\\/]|\\\\|(?<![\w/:])\/(?:Users|home|mnt|tmp|var)\/)[^"'“”「」\r\n]*/g,
    "<路径>",
  );

/**
 * @param {object} options
 * @param {(script: string, args?: unknown[]) => Promise<any>} options.exec 在页面里执行脚本，元素以引用返回
 * @param {(label: string, read: () => Promise<any>, timeout?: number) => Promise<any>} options.until 轮询到真值，超时抛错
 * @param {(element: any) => Promise<any>} options.click 对元素引用做一次真实点击
 */
export function createPicker({ exec, until, click }) {
  const run = (script, ...args) => exec(PAGE + script, args);
  const list = (dialog) => (Array.isArray(dialog) ? dialog : [dialog]);

  /** 此刻的弹窗、字段与候选：只取标题、id、名称与状态，不取提示文字和次要小字（里面有磁盘路径）。 */
  async function summary(dialog, label) {
    const now = await run(
      `const field = fieldOf(arguments[0], arguments[1]);
      return {
        dialogs: dialogs().map(nameOf),
        field: field && { value: field.getAttribute("data-value"), enabled: enabled(field), open: field.getAttribute("aria-expanded") === "true" },
        options: listOf(arguments[1]) && optionsOf(arguments[1]).map((el) => ({
          id: el.getAttribute("data-value"), name: text(el.querySelector(".k-picker-name")),
          selected: el.getAttribute("aria-selected") === "true", enabled: enabled(el) })),
      };`,
      list(dialog),
      label,
    );
    const field = now.field
      ? `字段“${label}”= ${JSON.stringify(now.field.value)}${now.field.enabled ? "" : "，不可用"}${now.field.open ? "，已展开" : ""}`
      : `没有看见字段“${label}”`;
    const shown = (now.options ?? []).slice(0, 20).map((o) => {
      const state = [o.selected && "已选", !o.enabled && "不可用"].filter(Boolean).join("、");
      return `${JSON.stringify(o.id)} ${o.name}${state && `（${state}）`}`;
    });
    const more = (now.options?.length ?? 0) - shown.length;
    const options = now.options
      ? `候选 ${now.options.length} 项：${shown.join("；")}${more > 0 ? `；另有 ${more} 项` : ""}`
      : "名单没有打开";
    return withoutPaths(`弹窗：${now.dialogs.join("、") || "无"}。${field}。${options}`);
  }

  async function wait(step, dialog, label, read, timeout) {
    try {
      return await until(`${step}（${list(dialog).join("／")} · ${label}）`, read, timeout);
    } catch (error) {
      const now = await summary(dialog, label).catch((reason) => `读不到页面：${reason.message}`);
      throw new Error(withoutPaths(`${error.message}\n${now}`), { cause: error });
    }
  }

  /** 字段出现且可用时返回它当前的 id；没有选择时是空字符串。`filled` 为真时等到预填出来。 */
  async function value(dialog, label, timeout, filled = false) {
    const found = await wait(
      filled ? "等字段预填好" : "等字段可用",
      dialog,
      label,
      () =>
        run(
          `const field = fieldOf(arguments[0], arguments[1]);
          return field && enabled(field) && (field.getAttribute("data-value") || !arguments[2])
            ? { id: field.getAttribute("data-value") } : null;`,
          list(dialog),
          label,
          filled,
        ),
      timeout,
    );
    return found.id;
  }

  /** 选好 id 对应的那一行；已经是它就不动。返回有没有真的换过。 */
  async function choose(dialog, label, id, timeout) {
    if ((await value(dialog, label, timeout)) === id) return false;
    const names = list(dialog);
    if (!(await run("return !!listOf(arguments[0]);", label)))
      await click(await run("return fieldOf(arguments[0], arguments[1]);", names, label));
    for (let attempt = 0; ; attempt++) {
      const option = await wait(
        `等候选 ${JSON.stringify(id)}`,
        dialog,
        label,
        () =>
          run(
            `return optionsOf(arguments[0]).find((el) => el.getAttribute("data-value") === arguments[1] && enabled(el)) ?? null;`,
            label,
            id,
          ),
        timeout,
      );
      try {
        await click(option);
        break;
      } catch (error) {
        // 名单重读时元素会换掉，这一次点击没有发生；重新找到同一个 id 再点。
        if (attempt >= 2 || !/stale element reference|no such element/.test(String(error))) throw error;
      }
    }
    await wait(
      `等字段变成 ${JSON.stringify(id)}`,
      dialog,
      label,
      () =>
        run(
          `return fieldOf(arguments[0], arguments[1])?.getAttribute("data-value") === arguments[2] && !listOf(arguments[1]);`,
          names,
          label,
          id,
        ),
      timeout,
    );
    return true;
  }

  return { value, choose, summary };
}

/** 导入弹窗的两个标题与保存位置的两个字段（src/library/ImportBarParts.tsx、SaveDestination.tsx）。 */
export const IMPORT_DIALOGS = ["导入图片", "从 Eagle 导入"];

/**
 * 导入弹窗打开后确认保存到 libraryId；预填对了就不动。返回预填的 id，供脚本断言预填规则（ADR-0016）。
 * 换图库会把文件夹放回未归类。
 */
export async function importInto(picker, libraryId, folderId = null, timeout) {
  const prefilled = await picker.value(IMPORT_DIALOGS, "放到图库", timeout, true);
  await picker.choose(IMPORT_DIALOGS, "放到图库", libraryId, timeout);
  await picker.choose(IMPORT_DIALOGS, "文件夹", folderId ?? UNASSIGNED, timeout);
  return prefilled;
}

// ---- 旧写法 ----

const STALE = [
  ["native-select", /\/\/select\b|[\w\])>*-]\s+select(?=\s*(?:[\]'"`,)[:.>]|$))/g],
  [
    "option-index",
    /\.(?:options\b(?=\s*(?:\?\.)?[[\]?.)])|selectedIndex\b)|@role=['"]option['"][^\]]*\]\s*\[\d+\]|\[data-index=/g,
  ],
  ["web-pin", /\.pin\s+canvas\b/g],
];
const CHANGE = /new Event\(\s*\\?['"`]change/g;

/** 去掉行注释，保留行号；字符串里的 `//` 前面不是空白，不受影响。 */
const code = (source) => source.replace(/(^|\s)\/\/ .*$/gm, "$1");

/**
 * 还在驱动已经换掉的控件的片段：原生 select 的选择器、按下标取选项、对 select 模拟 change、把原生钉图当网页查。
 * 滑块的 change、输入框的 value、Picker 的查找框与带参数的 data-value 都不算。
 */
export function staleDrivers(source) {
  const text = code(source);
  const hits = STALE.flatMap(([rule, pattern]) => [...text.matchAll(pattern)].map((m) => ({ rule, at: m.index })));
  for (const m of text.matchAll(CHANGE)) {
    const before = text.slice(Math.max(0, m.index - 300), m.index);
    if (/\bselect\b|[a-z]Select\b|\.options\b/.test(before)) hits.push({ rule: "simulated-change", at: m.index });
  }
  return hits
    .sort((a, b) => a.at - b.at)
    .map(({ rule, at }) => ({
      rule,
      line: text.slice(0, at).split("\n").length,
      snippet: text
        .slice(Math.max(0, at - 20), at + 40)
        .replace(/\s+/g, " ")
        .trim(),
    }));
}

/** 不看的文件：操作旧原型页面的脚本，以及带着正反样例的这两个文件自己。 */
export const NOT_DRIVERS = ["e2e/spec78-prototype.mjs", "e2e/lib/picker.mjs", "e2e/lib/picker.test.mjs"];
