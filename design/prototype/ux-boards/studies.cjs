// Local thumbnail samples only. Deterministic, invented coastal value studies.
// No UI or text is drawn here. Leave all placement, crops, veils and controls to React.
const palettes = [
  "192e55 e3999a ffd4a3 8e637a 312f48",
  "3d7d9a a1d1ce fff2d1 387185 1e4051",
  "b77665 f7cc96 fff5bd b1644b 543949",
  "2f2947 af7280 ffceb2 654664 292538",
  "74959a dbe4d6 fffff0 5b7b7d 263c46",
  "43336a e5a3a4 fdf0dc 82608e 312751",
  "6d8d82 e7d8aa fffff2 467368 203f40",
  "38466b 9eacbe d9e8fc 526180 25263d",
  "d75e44 ffbb76 fff4c5 b03541 492c46",
  "647fa7 ccd5ea fff8ee 7f89ac 263859",
  "4e5a77 f6b79f fff3ca 986785 493659",
  "4b7077 c7c9bd fde0ba 567478 223344",
];
function study(n, w, h) {
  const [sky, air, light, haze, ink] = palettes[(n - 1) % palettes.length].split(" ").map((s) => "#" + s);
  let seed = 193 * n;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const W = Math.round((w / h) * 600),
    x = Math.round((0.22 + rnd() * 0.57) * W),
    y = 130 + Math.round(rnd() * 145);
  const repeat = (k, fn) => Array.from({ length: k }, (_, i) => fn(i)).join("");
  const ridges = repeat(3, (i) => {
    let v = 330 + i * 38;
    return (
      '<path fill="' +
      haze +
      '" opacity="' +
      (0.25 + i * 0.21) +
      '" d="M0 480V' +
      v +
      repeat(
        48,
        (j) =>
          " L" + Math.round((W * (j + 1)) / 48) + " " + Math.round(v + Math.sin(j / 6 + n + i * 2) * 40 + rnd() * 19),
      ) +
      'V480Z"/>'
    );
  });
  const water = repeat(110, (i) => {
    const y = 417 + rnd() * 182;
    return (
      '<rect x="' +
      (i % 2 ? rnd() * W : x + (rnd() - 0.5) * (y - 350)) +
      '" y="' +
      y +
      '" width="' +
      (2 + rnd() * 39) +
      '" height="' +
      (1 + rnd() * 2) +
      '" fill="' +
      (i % 2 ? haze : light) +
      '" opacity="' +
      (0.1 + 0.45 * rnd()) +
      '"/>'
    );
  });
  const wires = repeat(
    4,
    (i) =>
      '<path d="M-5 ' +
      (50 + i * 13) +
      " Q" +
      W * 0.42 +
      " " +
      (180 + i * 20) +
      " " +
      W +
      " " +
      (95 + i * 13) +
      '" stroke="' +
      ink +
      '" stroke-width="2" fill="none"/>',
  );
  const pines = repeat(16, (i) => {
    const dx = rnd() * W,
      s = 0.3 + rnd() * 1.3;
    return (
      '<path fill="' +
      ink +
      '" transform="translate(' +
      dx +
      " " +
      (520 + 80 * rnd()) +
      ") scale(" +
      s +
      ')" d="M0 -176l-22 65 12 -5 -25 54 19 -5 -32 67h96l-32 -67 19 5 -25 -54 12 5Z"/>'
    );
  });
  const boat =
    '<g transform="translate(' +
    W * 0.55 +
    ' 452)"><path d="M-53 0H52L32 15H-35Z M-3 -6H-40L-3 -107Z" fill="' +
    ink +
    '"/><path d="M2 -100V-6H41Z" fill="' +
    light +
    '"/></g>';
  const houses = repeat(7, (i) => {
    const l = (i * W) / 6 - 32,
      t = 445 + rnd() * 110;
    return (
      '<g transform="translate(' +
      l +
      " " +
      t +
      ')"><path fill="' +
      ink +
      '" d="M0 170V0L42 -29 99 0V170Z"/><path fill="' +
      light +
      '" d="M12 20h10v17H12zM26 20h10v17H26zM60 20h16v17H60z"/></g>'
    );
  });
  const poles = wires + '<path fill="' + ink + '" d="M90 600L96 67h8l9 533zM56 92h96v7H56zM60 113h90v6H60z"/>' + houses;
  const birds = repeat(
    5,
    (i) =>
      '<path d="M' +
      (W * 0.51 + rnd() * W * 0.31) +
      " " +
      (110 + rnd() * 100) +
      'q6 -1 10 5q4 -8 12 -8q-6 2 -11 12z" fill="' +
      ink +
      '"/>',
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 600">
  <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".65" stop-color="${air}"/><stop offset="1" stop-color="${haze}"/></linearGradient></defs>
  <path fill="url(#sky)" d="M0 0H${W}V600H0Z"/>
  <circle fill="${light}" cx="${x}" cy="${y}" r="${35 + (n % 4) * 14}"/>
  ${ridges}<path fill="url(#sky)" opacity=".84" d="M0 413H${W}V600H0Z"/>${water}
  ${birds}${[boat, poles, pines, houses][n % 4]}
  <path fill="${ink}" d="M0 ${560 - (n % 3) * 42}Q${W * 0.6} 590 ${W} ${570 - (n % 4) * 27}V600H0Z"/></svg>`;
}
module.exports = {
  name: "synthetic-studies",
  enforce: "pre",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const match = /^\/__thumb\/[^/]+\/p(\d+)-(\d+)x(\d+)\//.exec(request.url ?? "");
      if (!match) return next();
      response.setHeader("Content-Type", "image/svg+xml");
      response.end(study(...match.slice(1).map(Number)));
    });
  },
};
