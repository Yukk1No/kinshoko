// 原创风景样张。仅作为图片协议的内容，不绘制界面。
export function art(n) {
  const dark = n % 2 === 0;
  const [sky, air, haze, far, middle, near, ink, sun] = dark
    ? ["#101932", "#58618a", "#eb9790", "#594975", "#363556", "#202341", "#10152a", "#fff3cb"]
    : ["#b3d5d3", "#fff6dc", "#ffd9aa", "#bea696", "#898f82", "#456260", "#193e40", "#fffdee"];
  let seed = n * 935;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const repeat = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join("");
  const hill = (color, y, amp, phase) =>
    '<path fill="' +
    color +
    '" d="M-20 1640 ' +
    repeat(
      247,
      (i) =>
        "L" +
        (i * 10 - 20) +
        " " +
        Math.round(
          y +
            amp * (Math.sin(i * 0.033 + phase) + 0.39 * Math.sin(i * 0.104 + phase) + 0.1 * Math.cos(i * 0.31)) +
            rand() * 16,
        ),
    ) +
    ' V1640Z"/>';
  const pine = (x, y, h, color) =>
    '<g transform="translate(' +
    x +
    " " +
    y +
    ") scale(" +
    h / 300 +
    ')" fill="' +
    color +
    '"><path d="M-5 0L0 -300L6 0Z"/>' +
    repeat(14, (i) => {
      const w = 6 + i * 5,
        t = -300 + i * 17;
      return '<path d="M0 ' + t + "l" + w + " 39 -" + w + " -13 -" + w + ' 9Z"/>';
    }) +
    "</g>";
  const x = 1280 + (n % 4) * 163;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600" viewBox="0 0 2400 1600"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="' +
    sky +
    '"/><stop offset=".46" stop-color="' +
    air +
    '"/><stop offset=".72" stop-color="' +
    haze +
    '"/><stop offset="1" stop-color="' +
    middle +
    '"/></linearGradient></defs><path fill="url(#s)" d="M0 0h2400v1600H0z"/>' +
    (dark
      ? repeat(
          92,
          () =>
            '<circle fill="#fff" opacity=".65" cx="' +
            rand() * 2400 +
            '" cy="' +
            rand() * 530 +
            '" r="' +
            (1 + rand() * 2) +
            '"/>',
        )
      : "") +
    '<circle cx="' +
    x +
    '" cy="515" r="167" fill="' +
    sun +
    '"/>' +
    repeat(
      40,
      () =>
        '<ellipse fill="' +
        sun +
        '" opacity=".16" cx="' +
        rand() * 2400 +
        '" cy="' +
        (400 + rand() * 520) +
        '" rx="' +
        (100 + rand() * 410) +
        '" ry="' +
        (1 + rand() * 12) +
        '"/>',
    ) +
    hill(far, 825, 151, n) +
    hill(middle, 955, 122, n + 0.9) +
    hill(near, 1120, 97, n + 2) +
    '<path fill="url(#s)" d="M0 1170h2400v430H0z"/>' +
    repeat(
      200,
      () =>
        '<rect fill="' +
        sun +
        '" opacity=".6" x="' +
        (x + (rand() - 0.5) * 490) +
        '" y="' +
        (1170 + rand() * 430) +
        '" width="' +
        rand() * 114 +
        '" height="4"/>',
    ) +
    '<path fill="' +
    ink +
    '" d="M0 905Q440 1140 1300 1320L490 1345 950 1600H0ZM2400 1020L1930 1200 2400 1230Z"/>' +
    repeat(30, (i) => pine(i * 32, 1080 + i * 8, 140 + rand() * Math.max(80, 710 - i * 23), ink)) +
    repeat(12, (i) => pine(2050 + i * 35, 1180 - i * 10, 80 + rand() * i * 33, ink)) +
    repeat(
      6,
      (i) =>
        '<path d="M0 0Q20 -4 31 14Q42 -4 67 -4Q46 2 31 22Q20 5 0 0" transform="translate(' +
        (780 + i * 94) +
        " " +
        (335 + rand() * 115) +
        ") scale(" +
        (rand() + 0.34) +
        ')" fill="' +
        ink +
        '"/>',
    ) +
    "</svg>"
  );
}
