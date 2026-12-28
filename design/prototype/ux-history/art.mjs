// Original synthetic colour studies, served as image content only.
const schemes = [
  ["#384b80", "#ffa77d", "#fff7bb", "#86667b", "#543e65", "#212940"],
  ["#167788", "#b1dfc7", "#fef7cb", "#59999d", "#256578", "#133a58"],
  ["#faf8f0", "#ffeec8", "#ff7743", "#d9cbb5", "#9b8986", "#504960"],
  ["#0c1730", "#406594", "#d1f5f5", "#2f486e", "#1d3052", "#081831"],
  ["#952d35", "#ffbd7a", "#fff3a3", "#ce593b", "#8a3435", "#462031"],
];
export function study(i) {
  const [top, base, sun, far, mid, near] = schemes[(i - 1) % 5];
  if (i % 5 === 2)
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 360">' +
      [near, mid, far, base, sun, "#fc9a62", "#c45747", "#722839"]
        .map((c, j) => '<rect x="' + j * 120 + '" width="120" height="360" fill="' + c + '"/>')
        .join("") +
      "</svg>"
    );
  const x = i % 2 ? 717 : 325;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 675" preserveAspectRatio="xMidYMid slice">
 <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".65" stop-color="${base}"/></linearGradient>
 <linearGradient id="sea" x2="0" y2="1"><stop stop-color="${base}"/><stop offset="1" stop-color="${mid}"/></linearGradient></defs>
 <rect width="1080" height="675" fill="url(#sky)"/>
 <circle cx="${x}" cy="245" r="92" fill="${sun}"/>
 <path fill="${far}" d="M0 296L97 220 191 268 243 244 412 331 532 308 642 361 788 311 867 322 990 238 1080 291V454H0Z"/>
 <path fill="${mid}" d="M0 255L147 279 298 371 362 369 523 433 617 397 740 408 957 316 1080 303V470H0Z"/>
 <path fill="url(#sea)" d="M0 439H1080V675H0z"/>
 ${Array.from({ length: 54 }, (_, j) => `<rect x="${x - 70 + Math.sin(j * 24) * 65}" y="${440 + j * 4}" width="${18 + ((j * 17) % 124)}" height="2" opacity=".6" fill="${sun}"/>`).join("")}
 <path fill="${near}" d="M0 374L212 460 319 486 482 549 475 565 373 570 658 675H0ZM1080 400L903 475 791 506 1020 525 895 574 774 624 1080 607Z"/>
 <g fill="${near}">${Array.from({ length: 23 }, (_, j) => `<path transform="translate(${j * 16},${390 + j * 5}) scale(${0.25 + ((j * 113) % 13) / 18})" d="M0 -285L-23 -193 -12 -198 -41 -104 -26 -110 -60 -15 -6 -21 -5 25 5 25 6 -21 60 -15 26 -110 41 -104 12 -198 23 -193Z"/>`).join("")}</g>
 <path fill="none" stroke="${near}" stroke-width="4" d="M447 179q15 -5 26 6q6 -13 21 -15M516 137q12 -4 20 5q5 -9 15 -11M393 159q8 -3 15 3q3 -6 11 -9"/></svg>`;
}
