import type { Mark, Sight } from "./flow";

// 主窗口此刻的样子，直接从画师看得见的界面上读：认稳定的类名与 `data-guide`，不认文字，中英文一样。
// 读界面而不读各处的状态，是因为教程说的每句话都要和眼前的画面对得上，包括安全模式藏起来的部分。

const DIALOG = ":is([role=dialog], [role=alertdialog]):not(.k-toast)";
const START = "[data-guide=import-start]";
const TARGETS: Record<Exclude<Mark, "card" | "color">, readonly string[]> = {
  import: ["[data-guide=import-empty]", ".k-import"],
  importFiles: ["[data-guide=import-files]"],
  importStart: [START],
  palette: [".color-btn", ".search-find.is-color"],
  clear: [".search-clear"],
  close: [".k-win-btn.is-close"],
  back: [".viewer-back"],
  dialogClose: [`${DIALOG} .k-dialog-x`],
  browse: [".rail-btn[data-section=browse]"],
};

/** 看得见、没被别的东西盖住的第一个。 */
function shown(selector: string): HTMLElement | null {
  for (const node of document.querySelectorAll<HTMLElement>(selector)) {
    const { left, top, width, height } = node.getBoundingClientRect();
    if (width < 2 || height < 2) continue;
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    if (hit && (node.contains(hit) || hit.contains(node))) return node;
  }
  return null;
}

/** 圈一张整张都露着的图；圈上了就不换，直到它滚出去。 */
function card(kept: string | null): HTMLElement | null {
  const wall = document.querySelector(".wall")?.getBoundingClientRect();
  if (!wall) return null;
  const whole = [...document.querySelectorAll<HTMLElement>(".card[data-id]")].filter((node) => {
    const box = node.getBoundingClientRect();
    return box.width > 2 && box.top >= wall.top && box.bottom <= wall.bottom && box.left >= wall.left;
  });
  const order = (node: HTMLElement) => node.getBoundingClientRect().top * 4 + node.getBoundingClientRect().left;
  return whole.find((node) => node.dataset.id === kept) ?? whole.sort((a, b) => order(a) - order(b))[0] ?? null;
}

/** 颜色的鲜艳程度与是不是红色：红铅笔圈在红色上看不清，灰的又不像一种颜色。 */
function liking(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  const high = Math.max(r, g, b);
  const vivid = high === 0 ? 0 : (high - Math.min(r, g, b)) / high;
  return r === high && r - Math.max(g, b) > 0.15 ? vivid - 1 : vivid;
}

/** 建议点哪一种：找得到、又不会几乎全留下的颜色里最鲜艳的。 */
function colorButton(kept: string | null): HTMLElement | null {
  const found = [...document.querySelectorAll<HTMLElement>(".preset[data-hex]")].flatMap((node) => {
    const count = Number(node.dataset.count ?? 0);
    return count > 0 && node.getBoundingClientRect().height > 2 ? [{ node, count }] : [];
  });
  const same = found.find(({ node }) => node.dataset.hex === kept);
  if (same) return same.node;
  const few = Math.max(1, Math.max(0, ...found.map(({ count }) => count)) * 0.75);
  const fits = found.filter(({ count }) => count <= few);
  return fits.sort((a, b) => liking(b.node.dataset.hex!) - liking(a.node.dataset.hex!))[0]?.node ?? null;
}

const AWAY_MS = 900;

/** 一扇主窗口的眼睛：记着上次圈的是哪一张、哪种颜色，和从什么时候起离开了图片墙。 */
export function createEyes(now: () => number = () => performance.now()) {
  let keptCard: string | null = null;
  let keptColor: string | null = null;
  let pictures: boolean | null = null;
  let left: { where: NonNullable<Sight["away"]>; since: number } | null = null;

  function awayNow(confirm: boolean): Sight["away"] {
    const here = ((): Sight["away"] => {
      if (!confirm && shown(DIALOG)) return "dialog";
      if (shown(".viewer-bar")) return "viewer";
      const browse = document.querySelector(".rail-btn[data-section=browse]");
      return browse && !browse.classList.contains("is-active") ? "section" : null;
    })();
    if (!here) left = null;
    else if (left?.where !== here) left = { where: here, since: now() };
    // 刚点开的那一下不催，停下来了才说怎么回去。
    return left && now() - left.since >= AWAY_MS ? left.where : null;
  }

  return {
    find(mark: Mark): HTMLElement | null {
      if (mark === "card") {
        const node = card(keptCard);
        keptCard = node?.dataset.id ?? null;
        return node;
      }
      if (mark === "color") return colorButton(keptColor);
      for (const selector of TARGETS[mark]) {
        const node = shown(selector);
        if (node) return node;
      }
      return null;
    },
    look(starting: boolean): Sight {
      const confirm = document.querySelector(START) !== null;
      const empty = shown("[data-guide=import-empty]") !== null;
      if (empty) pictures = false;
      else if (document.querySelector(".card[data-id]")) pictures = true;
      const presets = document.querySelector(".preset[data-hex]") !== null;
      const color = presets ? colorButton(keptColor) : null;
      keptColor = color?.dataset.hex ?? null;
      const count = document.querySelector<HTMLElement>(".result-count");
      const field = document.querySelector<HTMLInputElement>(".search-field input");
      return {
        pictures,
        starting: starting || document.querySelector(".k-task-cards [role=progressbar]") !== null,
        confirm,
        menu: shown("[data-guide=import-files]") !== null,
        empty,
        palette: presets ? "open" : document.querySelector(".color-btn[aria-disabled=true]") ? "held" : "shut",
        color: color && { name: color.querySelector(".preset-name")?.textContent ?? "", hex: color.dataset.hex! },
        finding: count !== null,
        found: count?.dataset.count ? Number(count.dataset.count) : null,
        typing: !!field?.value.trim(),
        picked: document.querySelector(".card[aria-selected=true]") !== null,
        away: awayNow(confirm),
      };
    },
  };
}
export type Eyes = ReturnType<typeof createEyes>;
