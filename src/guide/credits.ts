import done from "./art/face-done.webp";
import flat from "./art/face-flat.webp";
import line from "./art/face-line.webp";
import value from "./art/face-value.webp";
import adventure from "./samples/adventure.webp";
import asleep from "./samples/asleep.webp";
import autumnRun from "./samples/autumn-run.webp";
import chicory from "./samples/chicory.webp";
import coldAutumn from "./samples/cold-autumn.webp";
import cozy from "./samples/cozy.webp";
import eleanora from "./samples/eleanora.webp";
import flightOfSpring from "./samples/flight-of-spring.webp";
import mechanic from "./samples/mechanic.webp";
import nekoChibi from "./samples/neko-chibi.webp";
import onRaven from "./samples/on-raven.webp";
import rainCity from "./samples/rain-city.webp";

// 教程里用到的画与出处，都以 CC BY 4.0 授权；核对记录在 research/v14-guide-art-web 分支的
// docs/research/v14-guide-art.md。作者名照各发布页的写法，同一位作者前后拼法不同。

const MOREVNA = "Anastasia Majzhegisheva (Morevna Project)";
const MOREVNA_LATER = "Anastasia Mayzhegisheva (Morevna Project)";
const REVOY = "David Revoy";
const revoy = (page: string) => `https://www.peppercarrot.com/en/viewer/artworks__${page}_by-David-Revoy.html`;
const morevna = (page: string) => `https://morevnaproject.org/${page}/`;

export type Art = { title: string; author: string; source: string };
export const PAINTING: Art = {
  title: "Lubov’ in Love",
  author: MOREVNA,
  source: morevna("2017/08/30/new-artwork-lubov-love"),
};

/** 同一张画的四个阶段：做完的步骤越多，画得越完整。 */
export const STAGES = [line, value, flat, done] as const;
export const stageOf = (finished: number) => (finished >= 5 ? 3 : Math.min(2, Math.floor(finished / 2)));

export type Sample = Art & { url: string };
/** 手边没图时借用的示例图，放进图库里单独的文件夹。 */
export const SAMPLES: readonly Sample[] = [
  { url: eleanora, title: "Eleanora", author: MOREVNA, source: morevna("2018/01/15/new-artwork-eleanora") },
  { url: adventure, title: "Adventure", author: REVOY, source: revoy("2018-07-01_Adventure") },
  { url: coldAutumn, title: "Cold autumn", author: MOREVNA, source: morevna("2016/11/20/cold-autumn") },
  { url: chicory, title: "Chicory", author: REVOY, source: revoy("2019-10-17_chicory") },
  { url: autumnRun, title: "Autumn Run", author: REVOY, source: revoy("2020-09-06_Autumn-Run") },
  { url: mechanic, title: "Mechanic", author: MOREVNA, source: morevna("2016/11/19/artwork-mechanic") },
  { url: rainCity, title: "Rain City", author: REVOY, source: revoy("2022-12-06_Rain-City") },
  {
    url: onRaven,
    title: "Guy-In-Black on Raven",
    author: MOREVNA_LATER,
    source: morevna("2019/12/30/guy-in-black-on-raven-chibi"),
  },
  { url: asleep, title: "Asleep", author: REVOY, source: revoy("2022-06-30_Asleep") },
  {
    url: nekoChibi,
    title: "Guy-in-Black Neko Chibi",
    author: MOREVNA_LATER,
    source: morevna("2020/01/08/guy-in-black-neko-chibi"),
  },
  {
    url: flightOfSpring,
    title: "Flight of Spring",
    author: REVOY,
    source: revoy("2019-02-27_Flight-of-Spring_extended-version"),
  },
  { url: cozy, title: "Cozy", author: REVOY, source: revoy("2023-11-22_Cozy") },
];
