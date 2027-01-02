// 主窗口此刻什么样、要圈的东西在哪：只在教程开着时，从界面上现读。
// 页面各处不用知道有教程；这里认的类名由 sight.guard.test.ts 盯着，改名时会报出来。
import { i18n } from "../i18n/instance";
import type { GuideSight, GuideTarget } from "./flow";

// 菜单开着时，Base UI 给后面的整个界面标上 aria-hidden 和 data-base-ui-inert：画面还在，照样算看得见。
const AWAY = '[hidden], [inert], [aria-hidden="true"]:not([data-base-ui-inert])';
const shown = (element: Element | null | undefined): element is HTMLElement => {
  if (!(element instanceof HTMLElement) || element.closest(AWAY)) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
};
const first = (selector: string) => Array.from(document.querySelectorAll(selector)).find(shown) ?? null;
const named = (selector: string, text: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
    (one) => shown(one) && one.textContent?.trim() === text,
  );
/** 菜单行后面可能还写着快捷键，只认开头的名字。 */
const menuItem = (text: string) =>
  Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]")).find(
    (one) => shown(one) && one.textContent?.trim().startsWith(text),
  ) ?? null;

const firstCard = () => {
  const top = first(".wall")?.getBoundingClientRect().top ?? 0;
  // 圈得住整张的第一张，不去圈滚出去一半的。
  return (
    Array.from(document.querySelectorAll<HTMLElement>(".wall .card[data-id]")).find((card) => {
      const box = card.getBoundingClientRect();
      return shown(card) && box.top >= top - 1 && box.bottom <= window.innerHeight;
    }) ?? first(".wall .card[data-id]")
  );
};

export function locate(target: GuideTarget): HTMLElement | null {
  switch (target) {
    case "import":
      return first(".k-import");
    case "importEmpty":
      return named("button", i18n.t("workspace:empty.importFiles")) ?? first(".k-import");
    case "importFiles":
      return menuItem(i18n.t("shell:import.files"));
    case "importStart":
      return named("button", i18n.t("importing:plan.start")) ?? null;
    case "search":
      return first(".topbar > .search") ?? first(".search-find");
    case "clear":
      return named("button", i18n.t("workspace:empty.clearConditions")) ?? first(".search-clear");
    case "picture":
      return firstCard();
    case "pinWhole":
      return menuItem(i18n.t("common:image.pinWhole"));
    case "close":
      return first(".k-win-btn.is-close");
    case "back":
      return first(".viewer-back");
    case "browse":
      return first(".rail-btn[data-section=browse]");
    case "settings":
      return Array.from(document.querySelectorAll(".rail-foot .rail-btn")).filter(shown).at(-1) ?? null;
  }
}

/** 开着的菜单、下拉和浮层：教程卡要让开它们。 */
export const popups = () => Array.from(document.querySelectorAll(".k-popup")).filter(shown);
/** 墙上看得见的头几张图。 */
export const wallImageIds = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".wall .card[data-id]"))
    .filter(shown)
    .slice(0, 16)
    .map((card) => card.dataset.id!);

/** 没有条件时为空，正在数时为 "…"。 */
const resultCount = () => first(".result-count[data-short]")?.dataset.short ?? null;

type Known = Pick<GuideSight, "closeToTray" | "autostart" | "captureKey"> & { away: boolean };

export function createSight() {
  let counted: string | null = null;
  let found: GuideSight["found"] = null;
  return ({ away, ...known }: Known): GuideSight => {
    const count = resultCount();
    if (count === null) found = null;
    // 换了条件会先变成“…”再出数；用当时的时间作标记，窗口关掉重来也还是往后数。
    else if (count !== "…" && count !== counted)
      found = { stamp: Date.now(), count: Number.parseInt(count.replace(/\D/g, ""), 10) || 0 };
    counted = count;
    const importMenu = !!locate("importFiles");
    const pictureMenu = !!locate("pinWhole");
    const confirming = !!locate("importStart");
    const empty = !!named("button", i18n.t("workspace:empty.importFiles"));
    const page = first(".startup-splash")
      ? "loading"
      : first(".k-dialog")
        ? "dialog"
        : away
          ? "away"
          : first(".viewer-bar")
            ? "viewer"
            : empty || first(".wall")
              ? "wall"
              : "loading";
    return {
      ...known,
      page,
      empty,
      pictures: !!first(".wall .card[data-id]"),
      menu: importMenu ? "import" : pictureMenu ? "picture" : null,
      confirming,
      typing: !!(first(".search-field input") as HTMLInputElement | null)?.value.trim(),
      found: found && count !== "…" ? found : null,
      selected: !!first('.wall .card[aria-selected="true"]'),
    };
  };
}
