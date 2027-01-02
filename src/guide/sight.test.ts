import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSight, locate } from "./sight";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 20, 120, 32));
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
const look = () => createSight()({ away: false, closeToTray: true, autostart: false, captureKey: "F1" });
const WALL = '<div class="wall"><div class="card" data-id="1" aria-selected="true"></div></div>';

it("右键菜单开着时，后面的图片墙还算在：Base UI 只是让读屏先别念它", () => {
  document.body.innerHTML = `
    <div aria-hidden="true" data-base-ui-inert="">${WALL}</div>
    <div role="menu"><div role="menuitem">钉住整图<kbd>P</kbd></div></div>`;
  expect(look()).toMatchObject({ page: "wall", menu: "picture", pictures: true, selected: true });
  expect(locate("pinWhole")?.textContent).toBe("钉住整图P");
});

it("真收起来的不算", () => {
  document.body.innerHTML = `<div aria-hidden="true">${WALL}</div>`;
  expect(look()).toMatchObject({ page: "loading", pictures: false });
});
