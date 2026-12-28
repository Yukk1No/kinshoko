import { useRef } from "react";
import { render } from "@testing-library/react";
import { useIndicatorSlide } from "./useIndicatorSlide";
import css from "../shell/sidebar.css?raw";
// 左栏的动画（#608）：图库托盘展开、收起；选中行的短条在整个左栏里滑动。
import { act, fireEvent, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { animations, setMedia } from "../test/platform";
import { WorkspacePane } from "./WorkspacePane";
import { arrow, inA, loaded, props, section } from "./WorkspacePane.fixtures";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setMedia("(prefers-reduced-motion: reduce)", false);
});

const tray = (id: string) => section(id).querySelector<HTMLElement>(".lib-fold");

it("收起图库：托盘先留着、标成正在收起且不可操作，收起动画放完再拿掉", async () => {
  await loaded();
  fireEvent.click(arrow("A"));
  expect(tray("A")).toBeTruthy();
  vi.useFakeTimers();
  fireEvent.click(arrow("A"));
  expect(tray("A")?.hasAttribute("data-closing")).toBe(true);
  expect(tray("A")?.hasAttribute("inert")).toBe(true);
  act(() => {
    vi.advanceTimersByTime(400);
  });
  expect(tray("A")).toBeNull();
});

it("减少动态效果时收起直接拿掉", async () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  await loaded();
  fireEvent.click(arrow("A"));
  fireEvent.click(arrow("A"));
  expect(tray("A")).toBeNull();
});

it("进入子树首行时只有根上的短条滑动，落位后恢复行短条", async () => {
  const view = await loaded();
  const root = view.container.querySelector<HTMLElement>(".side-bands")!;
  root.style.setProperty("--t-indicator", "360ms");
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "folder", id: "A-child" })} />);
  const row = within(section("A")).getByRole("button", { name: /动作（/ });
  expect(row.closest(".side-bands")).toBe(root);
  expect(row.closest(".sidebar-tree .sidebar-tree")).toBeTruthy();
  expect(animations(row)).toHaveLength(0);
  const [slide] = animations(root);
  expect(slide.effect.getTiming().pseudoElement).toBe("::after");
  expect(root.hasAttribute("data-sliding")).toBe(true);
  expect(css).toMatch(/\.side-bands\[data-sliding\][^{]+\.k-row[^{}]+::after\s*\{\s*content: none/);
  slide.finish();
  expect(root.hasAttribute("data-sliding")).toBe(false);
});

function Pane({ id, remove = false }: { id: number; remove?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useIndicatorSlide(ref);
  return (
    <div className="side-bands" ref={ref}>
      <div className="side-scroll">
        {[1, 2, 3].map((n) =>
          remove && n === 1 ? null : (
            <div key={n} className="k-row" aria-current={n === id ? "page" : undefined} data-y={n * 100} />
          ),
        )}
      </div>
    </div>
  );
}
function setup() {
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, Number(this.dataset.y ?? 0) - (this.parentElement?.scrollTop ?? 0), 100, 30);
  });
  const view = render(<Pane id={1} />);
  const root = view.container.firstElementChild as HTMLElement;
  root.style.setProperty("--t-indicator", "360ms");
  root.style.setProperty("--spring", "cubic-bezier(0.2, 0.9, 0.25, 1.05)");
  const select = (id: number, remove = false) => view.rerender(<Pane id={id} remove={remove} />);
  return { root, rect, select };
}
it("生产样式将短条时长压缩为 .36s 时仍滑动 360 毫秒", () => {
  const { root, select } = setup();
  root.style.setProperty("--t-indicator", ".36s");
  select(2);
  expect(animations(root)[0].effect.getTiming().duration).toBe(360);
});

it.each([false, true])("滚动 60px 后从当前位置滑动，旧行移除 %s", (remove) => {
  const { root, select } = setup();
  root.firstElementChild!.scrollTop = 60;
  select(2, remove);
  const [slide] = animations(root);
  expect(slide.effect.getKeyframes()).toEqual([
    { transform: "translate(0px, 48px)" },
    { transform: "translate(0px, 148px)" },
  ]);
  expect(slide.effect.getTiming().duration).toBe(360);
  slide.cancel();
  expect(root.hasAttribute("data-sliding")).toBe(false);
});
it("50ms 改选接续当前画面，同一行提交不测量也不重播", () => {
  const { root, select, rect } = setup();
  select(2);
  const [first] = animations(root);
  rect.mockClear();
  select(2);
  expect(rect).not.toHaveBeenCalled();
  expect(animations(root)).toEqual([first]);
  Object.assign(first.effect, { getComputedTiming: () => ({ localTime: 50, progress: 0.6 }) });
  select(3);
  expect(first.playState).toBe("idle");
  expect(animations(root)[0].effect.getKeyframes()).toEqual([
    { transform: "translate(0px, 168px)" },
    { transform: "translate(0px, 308px)" },
  ]);
});
it("减弱动效时直接落位", () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  const { root, select, rect } = setup();
  select(2);
  expect(rect).not.toHaveBeenCalled();
  expect(animations(root)).toHaveLength(0);
  expect(root.hasAttribute("data-sliding")).toBe(false);
});

it("系统切到减弱动效时立即停下短条，恢复后可再次滑动", () => {
  const { root, select } = setup();
  select(2);
  const [slide] = animations(root);
  act(() => setMedia("(prefers-reduced-motion: reduce)", true));
  expect(slide.playState).toBe("idle");
  expect(root.hasAttribute("data-sliding")).toBe(false);
  act(() => setMedia("(prefers-reduced-motion: reduce)", false));
  select(3);
  expect(animations(root)).toHaveLength(1);
});

it("折叠结束后从重新测量的位置出发，即使旧行随后卸载", () => {
  const { root, select } = setup();
  const group = root.firstElementChild!;
  group.classList.add("sidebar-tree");
  (group.firstElementChild as HTMLElement).dataset.y = "70";
  fireEvent(group, Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "height" }));
  select(2, true);
  expect(animations(root)[0].effect.getKeyframes()).toMatchObject([
    { transform: "translate(0px, 78px)" },
    { transform: "translate(0px, 208px)" },
  ]);
});

it("折叠让目标改位时，从短条的当前画面续滑，终点没变不打断", () => {
  const { root, select } = setup();
  const group = root.firstElementChild!;
  group.classList.add("sidebar-tree");
  select(2);
  const [first] = animations(root);
  Object.assign(first.effect, { getComputedTiming: () => ({ progress: 0.6 }) });
  const end = () =>
    fireEvent(group, Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "height" }));
  end();
  expect(animations(root)).toEqual([first]);
  (group.children[1] as HTMLElement).dataset.y = "140";
  end();
  const [redirect] = animations(root);
  expect(redirect.effect.getKeyframes()).toEqual([
    { transform: "translate(0px, 168px)" },
    { transform: "translate(0px, 148px)" },
  ]);
  expect(root.hasAttribute("data-sliding")).toBe(true);
  expect(redirect.effect.getTiming().duration).toBe(360);
  redirect.finish();
  expect(root.hasAttribute("data-sliding")).toBe(false);
});

it("跨库直接按终点排，只有移动的图库做 FLIP，短条飞向最终行", async () => {
  const view = await loaded();
  const root = view.container.querySelector<HTMLElement>(".side-bands")!;
  root.style.setProperty("--t-slow", "260ms");
  root.style.setProperty("--t-indicator", "360ms");
  const b = section("B");
  const top = () => (tray("A") ? 180 : 40);
  vi.spyOn(b, "offsetTop", "get").mockImplementation(top);
  vi.spyOn(b.querySelector(".lib-head-name")!, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, top(), 100, 30),
  );
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "all" })} />);
  animations(root)[0].finish();
  animations(b)[0]?.finish();
  view.rerender(<WorkspacePane {...props} scope={{ kind: "library", libraryId: "B", scope: { kind: "all" } }} />);
  expect(tray("A")).toBeNull();
  expect(tray("B")).toBeTruthy();
  expect(tray("B")!.matches("[data-manual]")).toBe(false);
  expect(tray("B")!.querySelector("[data-manual]")).toBeNull();
  expect(css).not.toMatch(/\.sidebar-tree \.sidebar-tree\s*\{[^{}]*height var/);
  expect(animations(b)[0].effect.getKeyframes()).toMatchObject([
    { transform: "translateY(140px)" },
    { transform: "none" },
  ]);
  expect(animations(root)[0].effect.getKeyframes()).toMatchObject([{}, { transform: "translate(0px, 48px)" }]);
  expect(animations(section("A"))).toHaveLength(0);
});

it("切库提交中已经计入的滚动通知不早停，之后滚动仍连续跟随目标行", () => {
  const { root, select } = setup();
  const scroll = root.firstElementChild!;
  scroll.scrollTop = 60;
  select(2);
  const [first] = animations(root);
  Object.assign(first.effect, { getComputedTiming: () => ({ progress: 0.6 }) });
  fireEvent.scroll(scroll);
  expect(animations(root)).toEqual([first]);
  scroll.scrollTop = 80;
  fireEvent.scroll(scroll);
  expect(animations(root)[0].effect.getKeyframes()).toEqual([
    { transform: "translate(0px, 108px)" },
    { transform: "translate(0px, 128px)" },
  ]);
});
