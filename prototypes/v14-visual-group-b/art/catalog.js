// 图库里的每一张。同一组题材换颜色、换光，才能真的检验“同色”和“相像”。
const Catalog = (() => {
  const HAIR = {
    silver: { base: "#c9c8dd", dark: "#7f7ba6", light: "#f3f1fa", shine: "#ffffff", line: "#5a5480", tip: "#b9b4d8", lash: "#3a3150" },
    ink: { base: "#34304e", dark: "#171528", light: "#6c6796", shine: "#b9b6e0", line: "#12101f", tip: "#514c7a", lash: "#1a1626" },
    pink: { base: "#f0a3b4", dark: "#bb5f80", light: "#ffd6dc", shine: "#fff3f2", line: "#8f3f5e", tip: "#ffc4bd", lash: "#5a2638" },
    gold: { base: "#ecc67c", dark: "#b1793e", light: "#fff0c0", shine: "#fffdf0", line: "#7d4f28", tip: "#f9dc9a", lash: "#4d2f20" },
    teal: { base: "#6cb9bf", dark: "#2f6f86", light: "#c3efe8", shine: "#f0fffb", line: "#1e4d63", tip: "#9fe0d6", lash: "#183446" },
    chestnut: { base: "#9a5e47", dark: "#542c2a", light: "#d79f78", shine: "#ffe0bd", line: "#3a1c1d", tip: "#bd7a58", lash: "#2c1618" },
    violet: { base: "#9b86c9", dark: "#574384", light: "#d6c8f2", shine: "#fbf5ff", line: "#3d2c66", tip: "#c1a8e6", lash: "#2c1f49" },
    snow: { base: "#f2eeec", dark: "#a99fb4", light: "#ffffff", shine: "#ffffff", line: "#6f6580", tip: "#dcd3e2", lash: "#4a3f55" },
    red: { base: "#c9464a", dark: "#74202f", light: "#f58f78", shine: "#ffd9c4", line: "#4f1420", tip: "#e06a58", lash: "#33111a" },
  };
  const EYE = {
    blue: { top: "#1c2f6e", mid: "#3d78cf", low: "#8fd8f5", glint: "#c8f6ff", rim: "#16204c", pupil: "#0f1636", warm: "#b0556a" },
    amber: { top: "#6b2f14", mid: "#d98324", low: "#ffd873", glint: "#fff2b0", rim: "#471c0e", pupil: "#31120a", warm: "#c25c48" },
    green: { top: "#0f4a44", mid: "#2fa07f", low: "#b5efb0", glint: "#eaffd2", rim: "#0a302f", pupil: "#062423", warm: "#a8584e" },
    violet: { top: "#3a1f6b", mid: "#8857c9", low: "#e6b0f0", glint: "#ffe3fb", rim: "#25124a", pupil: "#1a0b38", warm: "#b4527c" },
    red: { top: "#5a0f22", mid: "#cf3a45", low: "#ff9f7a", glint: "#ffe0bc", rim: "#3b0816", pupil: "#2a0510", warm: "#c04a4c" },
    teal: { top: "#0e4058", mid: "#1f9ab0", low: "#9cf0e2", glint: "#e2fff6", rim: "#0a2a3e", pupil: "#071e2e", warm: "#a65568" },
  };
  const SKIN = {
    day: { base: "#fde9de", shade: "#e5a8a6", light: "#fffaf3", blush: "#f79a94", blushLine: "#d9656a", line: "#9a4d54" },
    dusk: { base: "#fbd6bd", shade: "#c57f8c", light: "#fff1cf", blush: "#ee8069", blushLine: "#c24f4e", line: "#84394a" },
    night: { base: "#d9cbe4", shade: "#8576b4", light: "#f7eefc", blush: "#d48bb0", blushLine: "#a45a8c", line: "#54407c" },
    cool: { base: "#f4ebf2", shade: "#a9a0cc", light: "#ffffff", blush: "#eda4b4", blushLine: "#c9718a", line: "#6d5a8a" },
  };
  const col = (base, dark, light, line) => ({ base, dark, light, line });
  const W = Wear;
  const G = [1000, 1333];
  const g = (id, title, p) => ({ id, title, kind: "girl", size: G, long: 1400, draw: (c) => People.girl(c, p) });
  const navy = col("#34406f", "#1f2648", "#5b6ca6", "#f3f1fa");
  const white = col("#f3f1f8", "#a9a6cb", "#ffffff");
  const list = [
    g("g01", "夏日窗边", { seed: 11, zoom: 1.12, ahoge: true, hair: HAIR.silver, eye: EYE.blue, skin: SKIN.day, tilt: -0.08, wind: 0.35, light: -1, back: "#dff2ff", wear: W.sailor(white, navy, col("#e2596b", "#9c2c46", "#ff9c98")), bg: W.skyBg([[0, "#3f86d6"], [0.55, "#8fcdf2"], [1, "#e6f7fb"]], { lit: "#ffffff", mid: "#d4e6f7", dark: "#8fb2de" }), deco: W.hairpin(col("#fff2f4", "#f2a9b8", "#ffffff"), 1), finish: { top: "#eaf6ff", bottom: "#8fa6e6", bloom: 0.3 } }),
    g("g02", "黄昏回头", { seed: 23, zoom: 1.32, dx: -40, dy: 30, hair: HAIR.chestnut, eye: EYE.amber, skin: SKIN.dusk, tilt: 0.07, wind: 0.8, light: 1, back: "#ffcf8a", rim: "#ffdca0", rimPower: 0.55, wear: W.knit(col("#f3dcc2", "#b98474", "#fff6e2")), bg: W.skyBg([[0, "#8a6fb2"], [0.4, "#f29b86"], [0.75, "#ffd28c"], [1, "#fff0c2"]], { lit: "#ffe6bd", mid: "#f0a58e", dark: "#a86f97", lx: 0.6 }), finish: { top: "#ffd9a0", bottom: "#8a5a9c", bloom: 0.42 } }),
    g("g03", "樱色耳机", { seed: 31, zoom: 1.2, dy: 10, ahoge: true, hair: HAIR.pink, eye: EYE.red, skin: SKIN.day, tilt: -0.05, style: "bob", mouth: "open", light: -1, back: "#ffe9ee", wear: W.dress(col("#fbdfe4", "#d996ae", "#fffafa"), col("#e8607d", "#9f3355", "#ffaab4")), bg: W.soft("#ffe3e4", "#f6b3c6", ["#ffffff", "#ffcad4", "#f58fae"], 44), deco: W.phones(col("#ffffff", "#c994ae", "#ffffff")), finish: { top: "#fff2ee", bottom: "#e58fb0", bloom: 0.3 } }),
    g("g04", "雪夜狐耳", { seed: 47, zoom: 1, dy: 40, hair: HAIR.snow, eye: EYE.teal, skin: SKIN.cool, tilt: 0.05, wind: 0.2, light: 1, back: "#b9c8ff", rim: "#dfe6ff", rimPower: 0.4, wear: W.kimono(col("#3b4a86", "#212a56", "#6b7fc0"), col("#f3f0fa", "#b3aed4", "#ffffff"), ["#c9d3ff", "#f4e4ff", "#93a5e8"]), bg: W.soft("#1c2352", "#5b6bb4", ["#dfe6ff", "#9fb0f0", "#ffffff"], 60), deco: W.ears(HAIR.snow, "#f2b8c4"), front: (c, w, h, r) => { for (let i = 0; i < 90; i++) { const s = r() < 0.1 ? r.in(9, 18) : r.in(2, 6); c.fillStyle = `rgba(255,255,255,${s > 8 ? 0.45 : 0.9})`; c.beginPath(); c.arc(r.in(0, w), r.in(0, h), s, 0, 7); c.fill(); } }, finish: { top: "#aebcff", bottom: "#2a2f6e", bloom: 0.42 } }),
    g("g05", "午后短发", { seed: 53, zoom: 1.42, dx: 40, dy: 20, hair: HAIR.gold, eye: EYE.green, skin: SKIN.day, tilt: 0.06, style: "bob", light: -1, back: "#fff3c4", rim: "#fff2c0", wear: W.sailor(white, col("#4d8a72", "#2b584c", "#82bfa0", "#fffdf0"), col("#f0b13e", "#a86a1c", "#ffe08c")), bg: W.windowBg("#e8d3a4", ["#fffbe0", "#dff0b8"], "#fff2bc"), finish: { top: "#fff6cf", bottom: "#a9a35e", bloom: 0.36 } }),
    g("g06", "霓虹雨夜", { seed: 61, zoom: 1.22, dx: 60, hair: HAIR.ink, eye: EYE.violet, skin: SKIN.night, tilt: -0.09, style: "bob", light: 1, back: "#ff6fc8", rim: "#ff8fd8", rimPower: 0.5, wear: W.knit(col("#2f2b48", "#15132a", "#7d5fa8")), bg: W.soft("#1c1238", "#5a2470", ["#ff5fb8", "#5fd2ff", "#9d6bff", "#ffd36b"], 70), deco: W.phones(col("#2b2745", "#120f22", "#ff8fd8")), finish: { top: "#ff9ad8", bottom: "#2a2f9c", bloom: 0.55 } }),
    g("g07", "紫藤花下", { seed: 71, zoom: 1.28, dx: 30, dy: 50, hair: HAIR.violet, eye: EYE.violet, skin: SKIN.cool, tilt: 0.09, wind: 0.5, light: -1, closed: true, back: "#f4e6ff", wear: W.dress(col("#efe6fa", "#a995d2", "#ffffff"), col("#8e73cc", "#54408c", "#cdb6f6")), bg: W.soft("#ece2fb", "#a68fdc", ["#ffffff", "#c9b4f2", "#8f76d2"], 54), deco: W.ribbonOn(col("#ffffff", "#b7a4dc", "#ffffff"), 1), front: (c, w, h, r) => { for (let i = 0; i < 9; i++) { const x = r.in(0, w); for (let k = 0; k < 40; k++) { const t = k / 40; c.fillStyle = B.fade(r.pick(["#b79cec", "#d9c6fa", "#8c6fd0"]), 0.86); c.beginPath(); c.ellipse(x + r.in(-1, 1) * 40 * (1 - t), t * h * 0.24, 13 * (1.2 - t), 9 * (1.2 - t), r.in(0, 3), 0, 7); c.fill(); } } }, finish: { top: "#fbf0ff", bottom: "#8f7ad0", bloom: 0.34 } }),
    g("g08", "海风", { seed: 83, zoom: 1.02, dx: -90, dy: -10, ahoge: true, hair: HAIR.teal, eye: EYE.teal, skin: SKIN.day, tilt: -0.1, wind: 1, light: -1, mouth: "open", back: "#e2fffa", wear: W.sailor(white, col("#3f9aa8", "#1f5f74", "#86d3d2", "#ffffff"), col("#ffd06a", "#c98a2c", "#fff0b8")), bg: W.skyBg([[0, "#2f8fc0"], [0.5, "#86d8dc"], [1, "#e9fbee"]], { lit: "#ffffff", mid: "#cfeef0", dark: "#7fc0d0" }), deco: W.ribbonOn(col("#ffffff", "#9ccfd6", "#ffffff"), -1), finish: { top: "#e9fffb", bottom: "#5f9fc6", bloom: 0.32 } }),
    g("g09", "赤发", { seed: 97, zoom: 1.5, dx: 30, dy: 0, hair: HAIR.red, eye: EYE.amber, skin: SKIN.dusk, tilt: 0.04, wind: 0.6, light: 1, back: "#ffb27a", rim: "#ffc890", rimPower: 0.45, wear: W.kimono(col("#2f2a3c", "#15121f", "#5e5068"), col("#d9403f", "#8a1f2c", "#ff8a6a"), ["#e4574e", "#f4b45c", "#f7e2c0"]), bg: W.soft("#4a1c2c", "#c2543c", ["#ffb35c", "#ff7a4a", "#ffe0a0"], 60), deco: W.hairpin(col("#f7c65a", "#b0702a", "#fff0b0"), -1), finish: { top: "#ffc98a", bottom: "#5a1f4a", bloom: 0.44 } }),
  ];
  return { list, HAIR, EYE, SKIN, col };
})();
