// 一份状态，加上几个到处用的小件。状态都能写在网址里，截图和检查用同一套入口（见 README“网址参数”）。
(() => {
  const { PRESETS, IMAGES, SMART, find, nameOf, apart, MOST } = window.Lib;
  const q = new URLSearchParams(location.search);
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const icon = (name, size = 16, w = 1.75) => window.ICONS[name].replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`).replaceAll('stroke-width="1.75"', `stroke-width="${w}"`);
  const tip = (label) => `aria-label="${esc(label)}" title="${esc(label)}"`;
  const pip = (hex, cls = "") => `<i class="pip ${cls}" style="--own:${hex}"></i>`;
  /** 一小笔颜料：和详情色卡同一支刮刀。画布由 ruler.js 的 dabs 统一补上。 */
  const dab = (hex, w = 20, h = 14) => `<span class="dab" data-paint="${hex}" data-w="${w}" data-h="${h}"></span>`;
  const byId = (id) => IMAGES.find((i) => i.id === id);
  const preset = (name) => PRESETS.find((p) => p.name === name).hex;
  const pair = (s) => s?.split(",").map(Number) ?? null;

  /** “灰紫,+樱粉,+暖黄”：带 + 的放在“任选其一”里。 */
  const parse = (s) => (s ?? "").split(",").filter(Boolean).map((w) => {
    const any = w[0] === "+";
    const name = any ? w.slice(1) : w;
    return { hex: name[0] === "#" ? name : preset(name), any };
  });

  const st = {
    theme: q.get("theme") ?? "light",
    scope: q.get("scope") ?? "smart", // all、smart，或者文件夹名
    tags: (q.get("tags") ?? "").split(",").filter(Boolean),
    colors: parse(q.get("colors") ?? "灰紫,+樱粉,+暖黄"),
    cur: +(q.get("cur") ?? 0), // 正在看哪一种：它的框带把手
    tol: +(q.get("tol") ?? 1), // 找多宽，一档管全部颜色
    into: false, // 下一种放进“任选其一”
    panel: q.get("panel") !== "0",
    sel: q.get("sel") ?? "w01",
    look: +(q.get("look") ?? -1), // 色卡上指着第几种
    dot: +(q.get("dot") ?? -1), // 找同色圆点指着第几个
    values: false,
    copied: null,
    clip: null,
    insp: q.get("insp") !== "0",
    side: q.get("side") !== "0",
    picking: q.has("picking"),
    view: q.get("view") ? { id: q.get("view"), zoom: pair(q.get("zoom")), drop: q.get("drop") !== "0", live: pair(q.get("live")), at: pair(q.get("at")) } : null,
    toast: null,
  };

  // ---- 张数。这里是什么地方、已经有什么条件，都从这几个函数过
  const inScope = () => (st.scope === "smart" ? IMAGES.filter((i) => i.tags.includes(SMART.tag)) : st.scope === "all" ? IMAGES : IMAGES.filter((i) => i.folder === st.scope));
  /** 现在这个地方、按标签找过之后的图；还没按颜色找。 */
  const pool = () => inScope().filter((i) => st.tags.every((t) => i.tags.includes(t)));
  const results = () => find(pool(), st.colors, st.tol);
  /** 单独找这一种，这里有几张。 */
  const alone = (hex, where = pool()) => find(where, [{ hex }], st.tol);
  /** 在已有的颜色之外再加这一种，剩几张。`skip` 是正在挪动的那一种，不和自己叠。 */
  const together = (hex, skip = null, any = st.into) => find(pool(), [...st.colors.filter((c) => c !== skip), { hex, any: skip ? skip.any : any }], st.tol);
  /** 已经有一种几乎一样的颜色时返回它。 */
  const twin = (hex, skip = null) => st.colors.find((c) => c !== skip && apart(c.hex, hex) < 0.045);
  const narrowed = () => st.scope !== "all" || st.tags.length > 0 || st.colors.length > 0;

  const groups = () => {
    const all = st.colors.filter((c) => !c.any).map((c) => [c]);
    const any = st.colors.filter((c) => c.any);
    return any.length ? [...all, any] : all;
  };
  const groupName = (g) => g.map((c) => nameOf(c.hex)).join(" 或 ");
  const add = (hex, any = st.into) => {
    const same = twin(hex);
    if (same) {
      st.cur = st.colors.indexOf(same);
      return same;
    }
    if (st.colors.length >= MOST) {
      window.App.toast(`最多同时找 ${MOST} 种颜色`);
      return null;
    }
    const c = { hex, any };
    st.colors.push(c);
    st.cur = st.colors.length - 1;
    return c;
  };
  const drop = (c) => {
    const i = st.colors.indexOf(c);
    if (i < 0) return;
    st.colors.splice(i, 1);
    if (st.cur >= i) st.cur = Math.max(0, st.cur - 1);
    if (!st.colors.length) st.into = false;
  };

  window.App = { q, st, $, $$, esc, clamp, icon, tip, pip, dab, byId, parse, pool, results, alone, together, twin, narrowed, groups, groupName, add, drop };
})();
