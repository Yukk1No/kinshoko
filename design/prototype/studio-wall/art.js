// 示意图：全部由代码画出，不用任何真实作品。每张图带标签、尺寸和“眼睛在哪一块”，供查找与框选使用。
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
let uid = 0;

const HAIR = { 银发: ["#d9dbe8", "#9aa0c4", "#ffffff"], 黑发: ["#3a3650", "#1d1a2e", "#8d8fc0"], 粉发: ["#f2a3b8", "#c96a8f", "#ffe3e6"], 金发: ["#f3d089", "#cf9550", "#fff6d6"], 蓝发: ["#7fa9dd", "#4a6db5", "#dcefff"], 棕发: ["#a3705a", "#6e4242", "#eec3a0"], 紫发: ["#a78bd0", "#6d559f", "#eadcff"] };
const EYES = { 蓝瞳: ["#1f3f8f", "#4fa8ef", "#c8f3ff"], 红瞳: ["#7a1230", "#e2455a", "#ffc4b0"], 金瞳: ["#8a4a10", "#eda92f", "#fff0a8"], 紫瞳: ["#432480", "#9a6be0", "#ecccff"], 绿瞳: ["#125048", "#3fb08c", "#d2ffd4"] };

function eye(x, y, s, side, c, mood, blank) {
  const id = "e" + ++uid, k = side;
  const T = (d) => `translate(${x} ${y}) scale(${s * k} ${s})`;
  if (mood === "闭眼") return `<g transform="${T()}" fill="none" stroke-linecap="round"><path d="M-15,-1 C-9,8 6,9 16,-2" stroke="#3b2430" stroke-width="2.6"/><path d="M12,2 l5,4 M7,5.5 l3,5" stroke="#3b2430" stroke-width="1.5"/></g>`;
  const white = "M-14,-5 C-10,-15 5,-18 14,-8 C15,2 11,13 3,15 C-6,16 -13,8 -14,-5Z";
  const iris = blank ? `<ellipse cx="0" cy="0" rx="10" ry="14.5" fill="none" stroke="#6d6580" stroke-width=".8"/><ellipse cx="0" cy="-1" rx="3.6" ry="5.5" fill="none" stroke="#6d6580" stroke-width=".6"/>` :
    `<ellipse cx="0" cy="0" rx="10.4" ry="15" fill="url(#${id})"/>
    <ellipse cx="0" cy="0" rx="9.9" ry="14.5" fill="none" stroke="${c[0]}" stroke-width="1.1"/>
    <path d="M-8,5 C-5,14 5,14 8,5 C5,9.5 -5,9.5 -8,5Z" fill="${c[2]}" opacity=".85"/>
    ${[-6, -3.4, 3.4, 6].map((q) => `<path d="M${q * .5},4 L${q},10" stroke="${c[2]}" stroke-width=".7" opacity=".6"/>`).join("")}
    <ellipse cx="0" cy="-1" rx="4" ry="6.2" fill="${c[0]}"/>
    <path d="M-14,-9 C-6,-17 8,-17 14,-9 L14,-6 C6,-10 -6,-10 -14,-5Z" fill="${c[0]}" opacity=".55"/>
    <ellipse cx="${-3.6 * k}" cy="-7" rx="3.3" ry="4" fill="#fff"/><circle cx="${4.3 * k}" cy="6" r="1.7" fill="#fff"/><circle cx="${-5.2 * k}" cy="1.5" r=".9" fill="#fff" opacity=".9"/>`;
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset=".08" stop-color="${c[0]}"/><stop offset=".55" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></linearGradient><clipPath id="${id}c"><path d="${white}"/></clipPath></defs>
  <g transform="${T()}"><path d="${white}" fill="${blank ? "#fff" : "#fffafa"}"/><g clip-path="url(#${id}c)">${iris}<path d="M-16,-18 H18 V-7 C6,-13 -6,-12 -16,-3Z" fill="#a78aa8" opacity="${blank ? 0 : .38}"/></g>
  <path d="M-16,-2 C-13,-14 2,-21 14,-11 L21,-12 L17.5,-7.5 L20.5,-5 L15,-4.5 C10,-14 -5,-15 -16,-2Z" fill="${blank ? "#5b5470" : mix(c[0], "#2a1722", .78)}"/>
  <path d="M-10,-18.5 C-2,-23 9,-21 15,-15.5" fill="none" stroke="#a9606a" stroke-width=".9" stroke-linecap="round"/>
  <path d="M-3,16 C4,16.5 10,13 12.5,8" fill="none" stroke="#7a4450" stroke-width="1" stroke-linecap="round"/></g>`;
}

const BANGS = [
  "M88,172 C82,118 108,84 152,84 C196,84 220,118 212,172 C209,160 206,151 201,144 C201,160 197,171 191,180 C190,163 186,150 179,140 C177,157 171,170 161,181 C163,164 160,150 154,138 C149,155 141,169 129,180 C132,163 131,151 127,141 C119,152 113,166 110,181 C104,171 101,158 101,146 C95,153 91,161 88,172Z",
  "M88,178 C80,118 108,84 152,84 C198,84 222,120 212,180 C206,158 196,140 178,124 C182,146 178,164 167,178 C167,158 160,142 148,130 C140,152 124,168 104,176 C108,166 110,156 110,147 C100,154 92,165 88,178Z",
  "M86,190 C78,118 108,84 151,84 C196,84 224,118 214,190 C210,166 200,142 184,128 C176,118 166,112 157,109 C160,124 158,136 153,147 C151,132 148,120 142,110 C126,120 104,142 86,190Z",
];
const LOCKS = "M90,150 C80,180 82,222 92,254 C96,240 98,226 97,212 C102,196 101,172 98,150Z M210,150 C220,180 218,222 208,254 C204,240 202,226 203,212 C198,196 199,172 202,150Z";
const BACK = {
  短发: "M80,180 C70,110 100,72 151,72 C202,72 230,110 220,180 C224,212 220,238 204,256 C196,262 176,250 150,250 C124,250 104,262 96,256 C80,238 76,212 80,180Z",
  长发: "M80,176 C70,108 100,72 151,72 C202,72 232,108 221,176 C228,240 246,320 236,420 L64,420 C54,320 73,240 80,176Z",
  双马尾: "M80,176 C70,108 100,72 151,72 C202,72 232,108 221,176 C224,205 214,232 200,246 L100,246 C86,232 76,205 80,176Z M84,132 C40,120 14,180 20,252 C24,310 6,350 -4,384 C36,372 62,328 62,272 C62,226 72,186 92,160Z M216,132 C260,120 286,180 280,252 C276,310 294,350 304,384 C264,372 238,328 238,272 C238,226 228,186 208,160Z",
};
const CLOTH = {
  水手服: (a) => `<path d="M58,420 C60,342 92,312 128,304 L172,304 C208,312 240,342 242,420Z" fill="#f6f4f4"/><path d="M128,300 L150,362 L172,300 C206,310 224,330 226,352 L176,352 L150,392 L124,352 L74,352 C76,330 94,310 128,300Z" fill="${a}"/><path d="M84,344 H128 L150,380 L172,344 H216" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M150,366 C130,352 116,360 114,378 C126,388 142,382 150,372 C158,382 174,388 186,378 C184,360 170,352 150,366Z M146,372 L134,412 L150,396 L166,412 L154,372Z" fill="#d8435b"/><path d="M150,366 C138,366 128,372 120,380 M150,366 C162,366 172,372 180,380" stroke="#8f2340" stroke-width="1.4" fill="none"/>`,
  衬衫: (a) => `<path d="M58,420 C60,342 92,312 128,304 L172,304 C208,312 240,342 242,420Z" fill="#fbfaf8"/><path d="M126,298 L150,336 L120,352 L108,318Z M174,298 L150,336 L180,352 L192,318Z" fill="#e6e4ee"/><path d="M143,336 H157 L161,352 L155,420 H145 L139,352Z" fill="${a}"/><path d="M143,336 H157 L159,350 H141Z" fill="${mix(a, "#000000", .25)}"/><path d="M88,360 C92,380 92,400 90,420 M212,360 C208,380 208,400 210,420" stroke="#c9c5da" stroke-width="2" fill="none"/>`,
  和服: (a) => `<path d="M50,420 C52,344 90,312 126,302 L174,302 C210,312 248,344 250,420Z" fill="${a}"/><path d="M122,300 L166,420 H196 L140,296Z M178,300 L146,366 L156,392 L196,306Z" fill="#fff6ee"/><path d="M116,302 L156,420 H170 L128,298Z" fill="${mix(a, "#1d1230", .35)}"/>${[[84, 372, 9], [220, 360, 11], [208, 402, 8], [104, 408, 7]].map(([x, y, r]) => [0, 72, 144, 216, 288].map((q) => `<ellipse cx="${x}" cy="${y - r * .7}" rx="${r * .42}" ry="${r * .62}" transform="rotate(${q} ${x} ${y})" fill="#ffe9e6"/>`).join("") + `<circle cx="${x}" cy="${y}" r="${r * .2}" fill="#e8b34f"/>`).join("")}`,
  卫衣: (a) => `<path d="M52,420 C54,344 88,314 122,306 L178,306 C212,314 246,344 248,420Z" fill="${a}"/><path d="M102,322 C100,296 124,290 150,306 C176,290 200,296 198,322 C192,346 168,356 150,356 C132,356 108,346 102,322Z" fill="${mix(a, "#1b1630", .22)}"/><path d="M118,316 C124,300 140,304 150,316 C160,304 176,300 182,316 C176,336 162,342 150,342 C138,342 124,336 118,316Z" fill="${mix(a, "#ffffff", .25)}"/><path d="M134,344 V392 M166,344 V386" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`,
};

const cloud = (x, y, s, o = 1) => `<g transform="translate(${x} ${y}) scale(${s})" opacity="${o}"><path d="M-90,30 C-120,30 -118,-4 -88,-4 C-90,-38 -46,-52 -28,-30 C-14,-66 44,-60 46,-22 C76,-34 104,-8 92,12 C112,18 106,34 88,34Z" fill="#fff"/><path d="M-90,30 C-60,14 -40,26 -22,14 C4,28 30,8 52,20 C68,12 84,18 92,12 C112,18 106,34 88,34Z" fill="#b9cdf0"/></g>`;
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const grad = (stops, a = "x1='0' y1='0' x2='0' y2='1'") => { const id = "g" + ++uid; return [`<linearGradient id="${id}" ${a}>${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join("")}</linearGradient>`, `url(#${id})`]; };

const BG = {
  天空: (W, H) => { const [d, f] = grad(["#3f86d8", "#8cc4f2", "#e6f5fb"]); return `<defs>${d}</defs><rect width="${W}" height="${H}" fill="${f}"/>${cloud(W * .2, H * .62, W / 260)}${cloud(W * .84, H * .4, W / 330, .95)}${cloud(W * .55, H * .9, W / 210)}`; },
  夕阳: (W, H) => { const [d, f] = grad(["#4a3f86", "#c65f86", "#f79a6b", "#ffd98f"]); return `<defs>${d}</defs><rect width="${W}" height="${H}" fill="${f}"/><circle cx="${W * .68}" cy="${H * .62}" r="${W * .11}" fill="#fff3c8"/><circle cx="${W * .68}" cy="${H * .62}" r="${W * .2}" fill="#fff3c8" opacity=".25"/>${[.2, .3, .42].map((y, i) => `<path d="M${W * (.02 + i * .2)},${H * y} C${W * (.2 + i * .2)},${H * (y - .03)} ${W * (.35 + i * .2)},${H * (y + .02)} ${W * (.6 + i * .2)},${H * (y - .01)} C${W * (.35 + i * .2)},${H * (y + .04)} ${W * (.2 + i * .2)},${H * (y + .02)} ${W * (.02 + i * .2)},${H * y}Z" fill="#ffb59a" opacity=".7"/>`).join("")}<path d="M0,${H * .78} H${W} V${H} H0Z" fill="#5a3f78"/>${[0, 1, 2, 3, 4].map((i) => `<path d="M${W * (.68 - .09 + i * .006)},${H * (.8 + i * .04)} h${W * (.2 - i * .02)}" stroke="#ffd6a0" stroke-width="${H * .008}" opacity=".85"/>`).join("")}`; },
  夜晚: (W, H) => { seed = 11; const [d, f] = grad(["#0f1433", "#27306b", "#5a5aa5"]); let s = `<defs>${d}</defs><rect width="${W}" height="${H}" fill="${f}"/>`; for (let i = 0; i < 40; i++) s += `<circle cx="${rnd() * W}" cy="${rnd() * H * .5}" r="${.4 + rnd() * 1.1}" fill="#fff" opacity="${.4 + rnd() * .6}"/>`; for (const [col, base] of [["#30366f", .5], ["#1a1d47", .64]]) for (let x = -10; x < W; ) { const w = W * (.07 + rnd() * .08), h = H * (base + (rnd() - .5) * .22); s += `<rect x="${x}" y="${h}" width="${w}" height="${H}" fill="${col}"/>`; for (let yy = h + 8; yy < H; yy += 11) for (let xx = x + 5; xx < x + w - 6; xx += 9) if (rnd() > .6) s += `<rect x="${xx}" y="${yy}" width="4.5" height="5.5" fill="${rnd() > .3 ? "#ffd98a" : "#9fd6ff"}" opacity="${.5 + rnd() * .5}"/>`; x += w + 2; } return s; },
  室内: (W, H) => { const [d, f] = grad(["#caa58c", "#a97f78"]), [d2, f2] = grad(["#fff8d8", "#ffe2a6"]); return `<defs>${d}${d2}</defs><rect width="${W}" height="${H}" fill="${f}"/><rect x="${W * .56}" y="${H * .08}" width="${W * .36}" height="${H * .46}" fill="${f2}"/><path d="M${W * .74},${H * .08} v${H * .46} M${W * .56},${H * .3} h${W * .36}" stroke="#7d5a56" stroke-width="${W * .014}"/><path d="M${W * .56},${H * .08} h${W * .36} v${H * .46} h-${W * .36}Z" fill="none" stroke="#7d5a56" stroke-width="${W * .022}"/><path d="M${W * .5},${H * .04} C${W * .54},${H * .3} ${W * .5},${H * .5} ${W * .46},${H * .62} H${W * .58} C${W * .62},${H * .4} ${W * .6},${H * .2} ${W * .6},${H * .04}Z" fill="#f4e6df" opacity=".9"/><path d="M${W * .12},${H} L${W * .46},${H * .68} L${W * .84},${H * .68} L${W * .62},${H}Z" fill="#ffe9b4" opacity=".55"/><path d="M${W * .06},${H * .34} h${W * .3} v${H * .02} h-${W * .3}Z" fill="#7d5a56"/>${["#7391b8", "#c86b6b", "#e6c987", "#6d8f7c", "#9a7fb0", "#d7dbe4"].map((c, i) => `<rect x="${W * (.08 + i * .036)}" y="${H * (.22 + (i % 3) * .015)}" width="${W * .03}" height="${H * (.12 - (i % 3) * .015)}" fill="${c}"/>`).join("")}`; },
  森林: (W, H) => { const [d, f] = grad(["#eaf6b8", "#8cc48a", "#2f6d64"]); return `<defs>${d}</defs><rect width="${W}" height="${H}" fill="${f}"/>${[[.12, "#5d9c78", .07], [.34, "#4a8a70", .05], [.8, "#3a7566", .1], [.95, "#5d9c78", .05]].map(([x, c, w]) => `<path d="M${W * x},0 h${W * w} l${W * .02},${H} h-${W * (w + .05)}Z" fill="${c}"/>`).join("")}<path d="M0,0 H${W} V${H * .14} C${W * .8},${H * .28} ${W * .7},${H * .1} ${W * .52},${H * .2} C${W * .36},${H * .1} ${W * .24},${H * .3} 0,${H * .2}Z" fill="#2c6a5a"/>${[.3, .46, .6].map((x) => `<path d="M${W * x},0 L${W * (x - .22)},${H} h${W * .1} L${W * (x + .05)},0Z" fill="#fffbd0" opacity=".28"/>`).join("")}<path d="M0,${H * .86} C${W * .3},${H * .78} ${W * .7},${H * .92} ${W},${H * .82} V${H} H0Z" fill="#24584f"/>`; },
  纯色: (W, H, c) => `<rect width="${W}" height="${H}" fill="${c}"/><circle cx="${W * .5}" cy="${H * .42}" r="${W * .4}" fill="${mix(c, "#ffffff", .35)}"/>`,
};

function girl(o) {
  const h = HAIR[o.hair], e = EYES[o.eye], line = o.line, id = "f" + ++uid;
  const sk = "#ffe9df", sh = "#f3b9b1", acc = o.acc || "#3d4a86";
  const F = "M95,160 C94,212 116,246 150,266 C184,246 206,212 205,160 C205,104 95,104 95,160Z";
  const mouth = { 微笑: `<path d="M140,239 C146,245 154,245 160,239" stroke="#a8404e" stroke-width="2" fill="none" stroke-linecap="round"/>`, 大笑: `<path d="M137,235 C145,238 155,238 163,235 C162,250 138,250 137,235Z" fill="#b8404f"/><path d="M143,244 C147,241 153,241 157,244 C154,248 146,248 143,244Z" fill="#f79aa0"/>`, 害羞: `<path d="M143,241 C146,238 149,243 152,240 C154,238 156,241 158,240" stroke="#a8404e" stroke-width="1.9" fill="none" stroke-linecap="round"/>`, 平静: `<path d="M144,240 H156" stroke="#a8404e" stroke-width="1.9" stroke-linecap="round"/>`, 闭眼: `<path d="M142,239 C147,243 153,243 158,239" stroke="#a8404e" stroke-width="1.9" fill="none" stroke-linecap="round"/>` }[o.mood];
  const blush = o.mood === "害羞" ? .75 : .4;
  const deco = { 蝴蝶结: `<g transform="translate(204 104) rotate(24)"><path d="M0,0 C-26,-26 -42,-10 -36,8 C-30,20 -12,12 0,0 C26,-26 42,-10 36,8 C30,20 12,12 0,0Z" fill="${acc}"/><path d="M0,0 C-14,-4 -24,0 -32,6 M0,0 C14,-4 24,0 32,6" stroke="${mix(acc, "#000000", .35)}" stroke-width="1.6" fill="none"/><rect x="-6" y="-7" width="12" height="14" rx="4" fill="${mix(acc, "#ffffff", .2)}"/></g>`, 发卡: `<path d="M98,138 l20,-15 M102,146 l20,-15" stroke="${acc}" stroke-width="4.5" stroke-linecap="round"/>`, 耳机: `<path d="M82,176 C70,96 106,66 151,66 C196,66 232,96 219,176" fill="none" stroke="${mix(acc, "#1b1830", .4)}" stroke-width="9"/><rect x="70" y="160" width="24" height="44" rx="11" fill="${acc}"/><rect x="207" y="160" width="24" height="44" rx="11" fill="${acc}"/><rect x="75" y="168" width="7" height="28" rx="3.5" fill="#fff" opacity=".45"/>`, 花: `<g transform="translate(98 122)">${[0, 72, 144, 216, 288].map((q) => `<ellipse cx="0" cy="-11" rx="7.5" ry="11" transform="rotate(${q})" fill="#fff"/><ellipse cx="0" cy="-7" rx="3" ry="6" transform="rotate(${q})" fill="#f7b9c6"/>`).join("")}<circle r="4" fill="#f0b840"/></g>` }[o.deco] || "";
  const strands = `<path d="M152,86 C150,104 152,122 154,138 M128,92 C122,110 124,128 127,141 M176,92 C182,110 180,126 179,140 M106,110 C100,124 99,136 101,146 M196,110 C202,122 203,134 201,144" fill="none" stroke="${h[1]}" stroke-width="1.5" stroke-linecap="round" opacity=".75"/>`;
  const rot = `rotate(${o.tilt || 0} 150 290)`;
  if (line) { // 线稿：同一张脸，只有线
    const L = `fill="${o.paper || "#fff"}" stroke="#4d4763" stroke-width="2" stroke-linejoin="round"`;
    return `<g ${o.flip ? `transform="translate(300 0) scale(-1 1)"` : ""}><g transform="${rot}"><path d="${BACK[o.style]}" ${L}/></g><g stroke="#4d4763" stroke-width="1.6"><g transform="translate(0 -20) scale(1 1.055)" style="filter:grayscale(1)">${CLOTH[o.cloth]("#ffffff").replace(/fill="#[0-9a-f]{6}"/g, `fill="${o.paper || "#fff"}"`)}</g><path d="M132,250 V300 C138,314 162,314 168,300 V250Z" ${L}/></g><g transform="${rot}"><path d="${F}" ${L}/>${eye(122, 196, 1.18, -1, e, o.mood, 1)}${eye(178, 196, 1.18, 1, e, o.mood, 1)}<path d="M106,166 C114,160 124,160 134,164 M166,164 C176,160 186,160 194,166 M150,222 l1.6,3" stroke="#4d4763" stroke-width="1.8" fill="none" stroke-linecap="round"/>${mouth.replaceAll("#a8404e", "#4d4763").replaceAll("#b8404f", "#fff").replaceAll("#f79aa0", "#fff")}<path d="${LOCKS}" ${L}/><path d="${BANGS[o.bang]}" ${L}/>${strands.replaceAll(h[1], "#8d86a4")}</g></g>`;
  }
  const [hd, hf] = grad([h[0], mix(h[0], h[1], .25), h[1]]), [bd, bf] = grad([mix(h[1], h[0], .25), h[1]]);
  const rim = o.rim ? `<path d="${BANGS[o.bang]}" fill="none" stroke="${o.rim}" stroke-width="2.4" opacity=".8"/>` : "";
  return `<defs>${hd}${bd}<clipPath id="${id}"><path d="${F}"/></clipPath><clipPath id="${id}b"><path d="${BANGS[o.bang]}"/></clipPath><radialGradient id="${id}r"><stop offset="0" stop-color="#ff8f92"/><stop offset="1" stop-color="#ff8f92" stop-opacity="0"/></radialGradient></defs>
  <g ${o.flip ? `transform="translate(300 0) scale(-1 1)"` : ""}>
  <g transform="${rot}"><path d="${BACK[o.style]}" fill="${bf}"/>${o.style === "长发" ? `<path d="M88,250 C80,310 76,360 84,420 M212,250 C222,310 226,360 216,420 M100,260 C98,320 94,380 100,420 M200,260 C204,320 206,380 200,420" stroke="${mix(h[1], "#1b1630", .25)}" stroke-width="2" fill="none" opacity=".6"/>` : ""}</g>
  <path d="M132,246 V300 C138,314 162,314 168,300 V246Z" fill="${sk}"/><path d="M132,254 C142,276 160,276 168,258 V284 C158,292 142,290 132,280Z" fill="${sh}"/><g transform="translate(0 -20) scale(1 1.055)">${CLOTH[o.cloth](acc)}</g>
  <g transform="${rot}"><path d="${F}" fill="${sk}"/><g clip-path="url(#${id})"><path d="${BANGS[o.bang]}" transform="translate(3 10)" fill="${sh}" opacity=".85"/><path d="${LOCKS}" transform="translate(5 2)" fill="${sh}" opacity=".7"/><ellipse cx="113" cy="222" rx="17" ry="9" fill="url(#${id}r)" opacity="${blush}"/><ellipse cx="187" cy="222" rx="17" ry="9" fill="url(#${id}r)" opacity="${blush}"/></g>
  <path d="M109,222 l3,-4 M115,223 l3,-4 M182,223 l3,-4 M188,222 l3,-4" stroke="#e86a74" stroke-width="1.2" stroke-linecap="round" opacity="${blush}"/>
  ${eye(122, 196, 1.18, -1, e, o.mood)}${eye(178, 196, 1.18, 1, e, o.mood)}
  <path d="M150,221 l1.8,3.4" stroke="#d9807c" stroke-width="1.8" stroke-linecap="round"/>${mouth}
  <path d="${LOCKS}" fill="${hf}"/><path d="${BANGS[o.bang]}" fill="${hf}"/><g clip-path="url(#${id}b)"><path d="M84,136 C100,112 124,106 150,106 C178,106 202,112 218,136 C214,130 208,127 204,132 C198,121 192,124 188,127 C180,114 172,120 166,122 C158,112 150,119 144,121 C134,113 128,121 122,125 C114,118 108,127 104,132 C96,127 90,130 84,136Z" fill="${h[2]}" opacity=".85"/></g>${strands}${rim}
  <path d="M106,166 C114,160 124,160 134,164 M166,164 C176,160 186,160 194,166" stroke="${mix(h[1], "#3b2030", .4)}" stroke-width="2" fill="none" stroke-linecap="round" opacity=".8"/>${deco}</g></g>`;
}

const wrap = (W, H, body, vb, filter) => `<svg xmlns="http://www.w3.org/2000/svg" width="${vb ? vb[2] * 4 : W * 3}" height="${vb ? vb[3] * 4 : H * 3}" viewBox="${vb ? vb.join(" ") : `0 0 ${W} ${H}`}">${filter ? `<g style="filter:${filter}">${body}</g>` : body}</svg>`;
const url = (svg) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

// 每行：发色 瞳色 发型 刘海 表情 衣服 背景 光线 头饰 强调色 构图 倾斜 翻转
const PEOPLE = [
  ["银发", "蓝瞳", "长发", 0, "平静", "水手服", "天空", "晴天", "", "#3d5a9c", "直", -4, 0],
  ["粉发", "红瞳", "双马尾", 1, "微笑", "卫衣", "纯色", "", "蝴蝶结", "#e0506e", "直", 5, 0, "#fbd3d6"],
  ["黑发", "金瞳", "长发", 0, "平静", "和服", "夜晚", "夜晚", "花", "#7d2f55", "长", -3, 1],
  ["金发", "蓝瞳", "短发", 2, "大笑", "衬衫", "夕阳", "逆光", "发卡", "#35589c", "横", 6, 0],
  ["蓝发", "金瞳", "短发", 1, "害羞", "卫衣", "室内", "室内光", "耳机", "#e2a13a", "直", 3, 0],
  ["紫发", "紫瞳", "长发", 2, "微笑", "水手服", "森林", "逆光", "", "#5b4590", "直", -6, 1],
  ["棕发", "绿瞳", "双马尾", 0, "大笑", "衬衫", "天空", "晴天", "", "#2f7a63", "方", 4, 0],
  ["银发", "红瞳", "短发", 1, "平静", "和服", "纯色", "", "", "#2d3358", "长", 0, 0, "#c9ccdf"],
  ["粉发", "蓝瞳", "长发", 2, "害羞", "水手服", "夕阳", "逆光", "花", "#4a4f97", "直", 5, 1],
  ["黑发", "紫瞳", "短发", 0, "微笑", "卫衣", "夜晚", "夜晚", "耳机", "#8a6fd0", "横", -5, 0],
  ["金发", "绿瞳", "长发", 0, "微笑", "和服", "森林", "晴天", "蝴蝶结", "#3f8a6f", "直", 2, 0],
  ["蓝发", "蓝瞳", "双马尾", 2, "平静", "水手服", "纯色", "", "", "#28407c", "直", -4, 0, "#cfe3f3"],
  ["棕发", "金瞳", "短发", 1, "闭眼", "衬衫", "室内", "室内光", "", "#a4573d", "方", -7, 0],
  ["紫发", "红瞳", "短发", 0, "大笑", "卫衣", "纯色", "", "发卡", "#f0b13c", "方", 6, 1, "#dccdf0"],
  ["银发", "紫瞳", "双马尾", 2, "微笑", "衬衫", "夜晚", "夜晚", "蝴蝶结", "#6a58b8", "直", 3, 0],
  ["粉发", "绿瞳", "短发", 0, "闭眼", "和服", "天空", "晴天", "花", "#e48a9c", "横", 4, 1],
  ["黑发", "蓝瞳", "长发", 1, "平静", "衬衫", "室内", "逆光", "", "#2e3f73", "长", -2, 0],
  ["蓝发", "红瞳", "长发", 0, "平静", "和服", "夕阳", "逆光", "", "#33457f", "直", 4, 0],
];
const SHAPE = { 直: [300, 400, 0, 0, 1], 长: [300, 480, 0, 60, 1], 方: [300, 300, 0, -20, 1], 横: [560, 360, 60, -90, 1.4] };
export const images = [];
const LIGHT = { 逆光: ["#ff9a6b", .16, "#ffe9b0"], 夜晚: ["#3b3f9a", .26, "#9fd0ff"], 室内光: ["#ffb765", .12, "#fff0c8"] };
const add = (im) => { im.id = "i" + images.length; im.name = `${im.title}.png`; images.push(im); return im; };

function person(p, i, line, tone) {
  const [hair, eyeC, style, bang, mood, cloth, bg, light, deco, acc, shape, tilt, flip, flat] = p;
  const [W, H, dx, dy, k] = SHAPE[shape], L = LIGHT[light];
  const g = girl({ hair, eye: eyeC, style, bang, mood, cloth, deco, acc, tilt, flip, line, rim: L?.[2] });
  const back = line ? `<rect width="${W}" height="${H}" fill="#fff"/>` : BG[bg](W, H, flat);
  const body = back + `<g transform="translate(${dx} ${dy}) scale(${k})">${g}</g>` + (L && !line ? `<rect width="${W}" height="${H}" fill="${L[0]}" opacity="${L[1]}"/>` : "");
  const ang = (tilt * Math.PI) / 180 * (flip ? -1 : 1), ex = (150 + 94 * Math.sin(ang)) * k + dx, ey = (290 - 94 * Math.cos(ang)) * k + dy;
  const eyes = [(ex - 56 * k) / W, (ey - 30 * k) / H, 112 * k / W, 54 * k / H];
  const tags = [hair, style, mood, cloth, ...(line ? ["线稿"] : tone ? ["黑白", eyeC] : [eyeC]), ...(line ? [] : bg === "纯色" ? [] : [bg === "夕阳" ? "夕阳" : bg]), ...(light && !line ? [light] : []), ...(deco ? [deco] : []), ...(mood === "闭眼" ? [] : [])].filter((t, n, a) => a.indexOf(t) === n && !(mood === "闭眼" && t === eyeC));
  return { title: `${hair.slice(0, 1)}${style}${line ? "线稿" : ""}${String(i + 1).padStart(2, "0")}`, svg: (vb) => wrap(W, H, body, vb, tone ? "grayscale(1) contrast(1.08)" : ""), W, H, tags, eyes, hairArea: [(ex - 72 * k) / W, (ey - 118 * k) / H, 144 * k / W, 92 * k / H], artist: ["灯里", "Mika", "sora_", "雨宮", "nao"][i % 5] };
}
const scene = (title, bg, W, H, tags) => ({ title, svg: (vb) => wrap(W, H, BG[bg](W, H), vb), W, H, tags, artist: ["雨宮", "sora_"][title.length % 2] });

const P = PEOPLE.map((p, i) => person(p, i));
const S = [scene("午后积云", "天空", 520, 320, ["天空", "晴天"]), scene("海边落日", "夕阳", 360, 480, ["夕阳", "海", "逆光"]), scene("十一点的城市", "夜晚", 560, 320, ["夜晚", "城市"]), scene("窗边", "室内", 420, 420, ["室内", "室内光"]), scene("林间光", "森林", 340, 460, ["森林", "逆光"])];
const D = [person(PEOPLE[5], 20, true), person(PEOPLE[1], 21, true), person(PEOPLE[8], 22, true), person(PEOPLE[2], 23, false, true), person(PEOPLE[13], 24, false, true), person(PEOPLE[10], 25, true)];
// 眼睛特写：同一张脸裁出来当作一张图
const C = [0, 1, 7, 10, 14, 4].map((n, k) => { const s = P[n], [x, y, w, h] = s.eyes, vb = [x * s.W - 6, y * s.H - 10 - (k % 2) * 14, w * s.W + 12, h * s.H + 18 + (k % 2) * 34]; return { title: `眼睛练习${k + 1}`, svg: () => s.svg(vb), W: vb[2] * 4, H: vb[3] * 4, tags: [s.tags.find((t) => t.endsWith("瞳")), "特写", s.tags[0]].filter(Boolean), artist: s.artist, eyes: [.04, .08, .92, .84] }; });
const order = [P[0], P[3], P[1], C[1], P[2], S[0], P[4], C[0], P[5], D[0], P[6], P[7], S[1], P[8], C[2], P[9], P[10], D[3], P[11], P[12], C[3], S[2], P[13], D[1], P[14], P[15], C[4], P[16], S[3], P[17], D[4], D[2], C[5], S[4], D[5]];
order.forEach((im, i) => { add(im); im.src = url(im.svg()); im.lib = i % 4 === 3 ? "私人收藏" : "工作参考"; im.folder = im.tags.includes("特写") ? "眼睛" : im.tags.includes("线稿") ? "线稿" : S.includes(im) ? "背景" : im.tags.includes("和服") ? "服装" : i % 3 ? "人物" : ""; im.adult = i === 17 || i === 22; im.at = `2026/12/${String(20 - (i % 18)).padStart(2, "0")}`; });

// pixiv 上的新作：没有收进图库的图
const NEW = [["蓝发", "紫瞳", "短发", 2, "微笑", "水手服", "夕阳", "逆光", "蝴蝶结", "#d05c7c", "直", 3, 1], ["银发", "绿瞳", "长发", 1, "害羞", "卫衣", "森林", "晴天", "", "#6aa78a", "直", -5, 0], ["金发", "红瞳", "双马尾", 0, "大笑", "和服", "夜晚", "夜晚", "花", "#a13a52", "横", 4, 0], ["黑发", "绿瞳", "短发", 2, "平静", "衬衫", "天空", "晴天", "", "#2f6b5a", "长", 2, 0], ["粉发", "金瞳", "长发", 0, "微笑", "水手服", "纯色", "", "发卡", "#c2547c", "方", -3, 1, "#fbe3c8"], ["紫发", "蓝瞳", "双马尾", 1, "平静", "卫衣", "室内", "室内光", "耳机", "#5b79c8", "直", 5, 0], ["棕发", "紫瞳", "长发", 2, "闭眼", "和服", "夕阳", "逆光", "", "#6a4a86", "直", -4, 1], ["银发", "金瞳", "短发", 0, "大笑", "衬衫", "纯色", "", "", "#c98a2c", "直", 6, 0, "#cfe6dc"]];
export const fresh = NEW.map((p, i) => { const im = person(p, 40 + i); im.id = "n" + i; im.name = im.title + ".png"; im.src = url(im.svg()); im.remote = true; im.at = "2026/12/22"; return im; });

// 画布上画到一半的那张：头发、衣服铺了底色，眼睛还空着
const wip = { hair: "银发", eye: "蓝瞳", style: "长发", bang: 0, mood: "微笑", cloth: "水手服", deco: "蝴蝶结", acc: "#4f63a8", tilt: 4 };
const wipSvg = (() => { const full = girl({ ...wip }); const blank = eye(122, 196, 1.18, -1, EYES.蓝瞳, "微笑", 1) + eye(178, 196, 1.18, 1, EYES.蓝瞳, "微笑", 1);
  return wrap(300, 400, `<rect width="300" height="400" fill="#fdfcfb"/>${full}<g transform="rotate(4 150 290)"><path d="M104,176 C112,170 134,170 141,180 L141,214 L104,216Z M159,180 C166,170 188,170 196,176 L196,216 L159,214Z" fill="#ffe9df"/>${blank}<path d="${BANGS[0]}" fill="none" stroke="#6d6580" stroke-width="1"/></g>`); })();
export const canvasArt = url(wipSvg);
