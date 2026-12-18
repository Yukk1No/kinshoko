/**
 * 取源码里某个组件的 JSX 起始标签（`<DialogShell …>`），供只读源码的扫描测试用。
 * 花括号里的 JSX 与箭头函数不影响标签结束位置。
 */
export function openingTags(source: string, component: string): string[] {
  const tags: string[] = [];
  const open = `<${component}`;
  let from = 0;
  while (from < source.length) {
    const start = source.indexOf(open, from);
    if (start < 0) return tags;
    const after = source[start + open.length];
    if (after && /[\w-]/.test(after)) {
      from = start + 1;
      continue;
    }
    let quote: string | null = null;
    let depth = 0;
    let end = -1;
    for (let i = start + 1; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth = Math.max(0, depth - 1);
      else if (ch === ">" && depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) return tags;
    tags.push(source.slice(start, end + 1));
    from = end + 1;
  }
  return tags;
}

/** 起始标签里一个属性的原始写法：`{…}`、`"…"`，只写名字时是 "true"，没写是 null。 */
export function jsxProp(tag: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}(?:\\s*=\\s*(\\{[\\s\\S]*?\\}|"[^"]*"|'[^']*'))?(?=\\s|/?>)`).exec(tag);
  if (!match) return null;
  return match[1]?.trim() ?? "true";
}

/** 属性是字符串字面量时取出它的值，否则 null。 */
export function stringPropValue(raw: string | null): string | null {
  if (raw === null) return null;
  const unwrapped = raw.startsWith("{") && raw.endsWith("}") ? raw.slice(1, -1).trim() : raw;
  const quoted = /^"([\s\S]*)"$|^'([\s\S]*)'$/.exec(unwrapped);
  return quoted ? (quoted[1] ?? quoted[2]) : null;
}

/** 把起始标签里每个 `{…}` 的内容清空，只留标签本身的属性；嵌在 `footer={…}` 里的元素属性不会被误认。 */
export function withoutExpressions(tag: string): string {
  let out = "";
  let depth = 0;
  for (const ch of tag) {
    if (ch === "{") {
      if (depth === 0) out += ch;
      depth++;
    } else if (ch === "}") {
      depth = Math.max(0, depth - 1);
      if (depth === 0) out += ch;
    } else if (depth === 0) out += ch;
  }
  return out;
}
