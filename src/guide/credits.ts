// 教程里用到的画：作者、作品名、原页面。都是 CC BY 4.0，要在软件里看得到的地方署名（设置 › 通用 › 新手教程）。
// 改动：《Lubov’ in Love》拆成了线稿到完成的几层并裁掉边缘；其余各张缩小并转成 WebP。《Lubov’ in Love》的线稿在夜间换成浅色。
// 作者的姓在她自己的页面上写法不同：2018 年 2 月前是 Majzhegisheva，之后是 Mayzhegisheva。
const MAJZHEGISHEVA = "Anastasia Majzhegisheva";
const MAYZHEGISHEVA = "Anastasia Mayzhegisheva";
const REVOY = "David Revoy";
const morevna = (path: string) => `https://morevnaproject.org/${path}/`;
const pepper = (name: string) => `https://www.peppercarrot.com/en/viewer/artworks__${name}_by-David-Revoy.html`;

export type Credit = { title: string; author: string; url: string };
export const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

/** 开场和教程卡上的那张。 */
export const PAINTING: Credit = {
  title: "Lubov’ in Love",
  author: MAJZHEGISHEVA,
  url: morevna("2017/08/30/new-artwork-lubov-love"),
};

/** “用示例图”放进图库的几张；`file` 是 ./samples 里的文件名。 */
export const SAMPLES = [
  { file: "lubov", ...PAINTING },
  { file: "mechanic", title: "Mechanic", author: MAJZHEGISHEVA, url: morevna("2016/11/19/artwork-mechanic") },
  { file: "cold-autumn", title: "Cold autumn", author: MAJZHEGISHEVA, url: morevna("2016/11/20/cold-autumn") },
  { file: "eleanora", title: "Eleanora", author: MAJZHEGISHEVA, url: morevna("2018/01/15/new-artwork-eleanora") },
  {
    file: "neko",
    title: "Guy-in-Black Neko",
    author: MAYZHEGISHEVA,
    url: morevna("2020/01/08/guy-in-black-neko-chibi"),
  },
  {
    file: "raven",
    title: "Guy-In-Black on Raven",
    author: MAYZHEGISHEVA,
    url: morevna("2019/12/30/guy-in-black-on-raven-chibi"),
  },
  { file: "adventure", title: "Adventure", author: REVOY, url: pepper("2018-07-01_Adventure") },
  {
    file: "flight-of-spring",
    title: "Flight of Spring",
    author: REVOY,
    url: pepper("2019-02-27_Flight-of-Spring_extended-version"),
  },
  { file: "winter-fairies", title: "Winter Fairies", author: REVOY, url: pepper("2020-12-21_Winter-Fairies") },
  { file: "spooky-cute-house", title: "Spooky Cute House", author: REVOY, url: pepper("2021-05-19_Spooky-Cute-House") },
  { file: "rain-city", title: "Rain City", author: REVOY, url: pepper("2022-12-06_Rain-City") },
  { file: "cozy", title: "Cozy", author: REVOY, url: pepper("2023-11-22_Cozy") },
] as const satisfies readonly (Credit & { file: string })[];
