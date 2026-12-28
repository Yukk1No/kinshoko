import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeldWall, HOLD_LIMIT_MS, IMAGE_LIMIT_MS } from "./HeldWall";
import { setMedia } from "../test/platform";

// 换文件夹、加筛选：旧图留到新图备好，再淡掉。

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.style.setProperty("--t-fast", "120ms");
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.style.removeProperty("--t-fast");
});

type State = {
  view: string;
  ready: boolean;
  empty?: boolean;
  stack?: boolean;
  loaded?: boolean;
  safe?: boolean;
  origin?: string;
};

function start(first: State) {
  let state = first;
  const holding = vi.fn();
  const ui = () => (
    <div>
      <HeldWall viewKey={state.view} ready={state.ready} resetKey={state.safe ?? false} onHoldingChange={holding} />
      <div key={state.view} data-wall-scroller="">
        {state.ready && state.empty && <p>还没有图</p>}
        {state.ready && !state.empty && (
          <div className="card" data-id={state.view} data-wall-item={state.view}>
            {state.stack && (
              <div className="stack-sheet" aria-hidden="true">
                <img alt="" />
              </div>
            )}
            <div className={state.stack ? "stack-cover" : undefined}>
              <img alt={state.view} data-loaded={(state.loaded ?? true) ? "" : undefined} />
            </div>
            {state.origin && <div className="trash-origin-slot">{state.origin}</div>}
          </div>
        )}
      </div>
    </div>
  );
  const { rerender, container, unmount } = render(ui());
  const layer = container.querySelector<HTMLElement>(".wall-held")!;
  return {
    layer,
    holding,
    unmount,
    set: (next: Partial<State>) => {
      state = { ...state, ...next };
      rerender(ui());
    },
    wall: () => container.querySelector<HTMLElement>("[data-wall-scroller]")!,
  };
}
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const FRAME = 16;

it("旧图照下来盖着，新图备好后淡掉再收走；照下来的不算格子", () => {
  const page = start({ view: "人物", ready: true });
  page.wall().scrollTop = 240;
  page.set({ view: "场景", ready: false });
  expect(page.layer.querySelector("img")?.alt).toBe("人物");
  expect(page.layer.querySelector<HTMLElement>(".wall-canvas")?.style.top).toBe("-240px");
  expect(page.layer.querySelector("[data-id], [data-wall-item], [data-wall-scroller]")).toBeNull();
  expect(page.layer.dataset.over).toBe("");
  expect(page.holding.mock.calls).toEqual([[true]]);
  page.set({ ready: true });
  pass(FRAME);
  expect(page.layer.dataset.fading).toBe("");
  expect(page.holding.mock.calls).toEqual([[true], [false]]);
  pass(119);
  expect(page.layer.querySelector("img")?.alt).toBe("人物");
  pass(1);
  expect(page.layer.childNodes).toHaveLength(0);
});

it("回收站左下的图库名跟着旧图一起照下来，按图库筛选时不闪掉", () => {
  const page = start({ view: "全部", ready: true, origin: "角色" });
  page.set({ view: "角色", ready: false });
  expect(page.layer.querySelector(".card > .trash-origin-slot")?.textContent).toBe("角色");
});

it("结果到了、缩略图还没到时再等一会儿，不一直等", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  page.set({ ready: true, loaded: false });
  pass(IMAGE_LIMIT_MS - 2 * FRAME);
  expect(page.layer.dataset.fading).toBeUndefined();
  pass(3 * FRAME);
  expect(page.layer.dataset.fading).toBe("");
  expect(page.holding).toHaveBeenLastCalledWith(false);
});

it("叠纸只等封面，封面就绪后下一帧放行，不等衬页", async () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", stack: true, loaded: false });
  pass(FRAME);
  expect(page.layer.dataset.fading).toBeUndefined();
  expect(page.holding).toHaveBeenLastCalledWith(true);
  page.set({ loaded: true });
  await Promise.resolve();
  pass(FRAME);
  expect(page.layer.dataset.fading).toBe("");
  expect(page.holding).toHaveBeenLastCalledWith(false);
});

it("切换首帧刚开始淡入的主图先绘制一帧，衬页一直未到也放行", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", stack: true });
  page.wall().querySelector(".stack-cover img")!.setAttribute("data-loaded", "fade");
  pass(FRAME);
  expect(page.layer.dataset.fading).toBeUndefined();
  pass(FRAME);
  expect(page.layer.dataset.fading).toBe("");
  expect(page.holding).toHaveBeenLastCalledWith(false);
});

it("缓存封面不多等一帧，即使衬页刚开始淡入", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", stack: true });
  page.wall().querySelector(".stack-cover img")!.setAttribute("data-loaded", "instant");
  page.wall().querySelector(".stack-sheet img")!.setAttribute("data-loaded", "fade");
  pass(FRAME);
  expect(page.layer.dataset.fading).toBe("");
});

it("新结果迟迟不到时不再留旧图", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  pass(HOLD_LIMIT_MS - 1);
  expect(page.layer.dataset.fading).toBeUndefined();
  pass(1);
  expect(page.layer.dataset.fading).toBe("");
  expect(page.holding).toHaveBeenLastCalledWith(false);
});

it("等过了头、正在淡掉时又换一处，不会留下副本", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  pass(HOLD_LIMIT_MS + 50);
  page.set({ view: "道具" });
  expect(page.layer.childNodes).toHaveLength(0);
});

it("连着换几处：一直留着最先看到的那面，露出来以后再换才换成新的", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  page.set({ view: "道具", ready: false });
  expect(page.layer.querySelector("img")?.alt).toBe("人物");
  expect(page.holding.mock.calls).toEqual([[true]]);
  page.set({ ready: true });
  pass(FRAME);
  page.set({ view: "场景", ready: false });
  expect(page.layer.querySelector("img")?.alt).toBe("道具");
  expect(page.layer.dataset.fading).toBeUndefined();
  expect(page.holding.mock.calls).toEqual([[true], [false], [true]]);
});

it("没等到新图又切回原处时直接收掉，不继续暂停", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", loaded: false });
  page.set({ view: "人物" });
  expect(page.layer.childNodes).toHaveLength(0);
  expect(page.holding.mock.calls).toEqual([[true], [false]]);
});

it("开关安全模式时当场收掉", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  page.set({ safe: true });
  expect(page.layer.childNodes).toHaveLength(0);
  expect(page.holding).toHaveBeenLastCalledWith(false);
  page.set({ ready: true });
  page.set({ view: "道具", ready: false, safe: false });
  expect(page.layer.childNodes).toHaveLength(0);
});

it("等待时开减弱动效就撤掉副本并恢复输入，再换也不挡", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", loaded: false });
  act(() => setMedia("(prefers-reduced-motion: reduce)", true));
  page.set({ view: "人物" });
  expect(page.layer.childNodes).toHaveLength(0);
  expect(page.holding.mock.calls).toEqual([[true], [false]]);
});

it("等图时卸载立即解除暂停，后续计时不再触发", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", loaded: false });
  page.unmount();
  pass(HOLD_LIMIT_MS);
  expect(page.holding.mock.calls).toEqual([[true], [false]]);
});

it.each([
  ["什么也没读到", { ready: false }],
  ["是空的", { ready: true, empty: true }],
])("旧墙%s时没有可留的，新墙照常入场", (_name, old) => {
  const page = start({ view: "人物", ...old });
  page.set({ view: "场景" });
  expect(page.layer.childNodes).toHaveLength(0);
  expect(page.layer.dataset.over).toBeUndefined();
  page.unmount();
});

it("只留下可见卡片和四角标记，不深克隆墙或复制交互节点", () => {
  const page = start({ view: "A", ready: true });
  const wall = page.wall();
  const clone = vi.spyOn(wall, "cloneNode");
  wall.insertAdjacentHTML(
    "beforeend",
    '<div class="k-marks"><div data-wall-badge="top-start"><button data-wall-control="A" tabindex="0">3</button></div></div><div class="card" data-wall-item="B">far</div>',
  );
  wall.lastElementChild!.getBoundingClientRect = () => new DOMRect(0, 900, 100, 100);
  page.set({ view: "B", ready: false });
  expect(clone).not.toHaveBeenCalledWith(true);
  expect(page.layer.querySelectorAll(".card")).toHaveLength(1);
  expect(page.layer.querySelector(".k-marks")?.textContent).toBe("3");
  expect(page.layer.querySelector("[data-wall-control],[tabindex],[data-wall-item]")).toBeNull();
  expect(page.layer.querySelector("img")?.decoding).not.toBe("sync");
});

it("等图期间不轮询，加载失败事件也能放行", () => {
  const page = start({ view: "A", ready: true });
  page.set({ view: "B", loaded: false });
  const img = page.wall().querySelector("img")!;
  const measure = vi.spyOn(window, "requestAnimationFrame");
  pass(6 * FRAME);
  expect(measure.mock.calls.length).toBeLessThanOrEqual(1);
  img.dataset.failed = "";
  img.dispatchEvent(new Event("error"));
  pass(FRAME);
  expect(page.layer.dataset.fading).toBe("");
});

it("滚动窗口两侧的预挂载卡片不入快照，遮蔽卡片不带标记或衬页", () => {
  const page = start({ view: "A", ready: true, stack: true });
  const wall = page.wall();
  wall.scrollTop = 300;
  const card = wall.querySelector<HTMLElement>(".card")!;
  card.style.cssText = "left:0px;top:280px;width:100px;height:110px";
  card.dataset.veiled = "true";
  wall.insertAdjacentHTML(
    "beforeend",
    '<div class="k-marks">hidden</div><div class="card" style="top:10px;height:90px"></div><div class="card" style="top:900px;height:100px"></div>',
  );
  page.set({ view: "B", ready: false });
  expect(page.layer.querySelectorAll(".card")).toHaveLength(1);
  expect(page.layer.querySelector(".card[data-veiled=true] .stack-cover img")).not.toBeNull();
  expect(page.layer.querySelector(".k-marks,.stack-sheet")).toBeNull();
});

it("新墙没有可见区域时不继续等待", () => {
  const page = start({ view: "A", ready: true });
  page.set({ view: "B", loaded: false });
  page.wall().querySelector<HTMLElement>(".card")!.style.cssText = "top:10px;height:100px;width:100px";
  Object.defineProperty(page.wall(), "clientWidth", { value: 800 });
  page.wall().getBoundingClientRect = () => new DOMRect();
  pass(FRAME);
  expect(page.holding).toHaveBeenLastCalledWith(false);
});

it("原生 load 当帧到达，次帧恢复输入，不依赖属性回调先到", () => {
  const page = start({ view: "A", ready: true });
  page.set({ view: "B", loaded: false });
  pass(FRAME);
  const img = page.wall().querySelector("img")!;
  img.dispatchEvent(new Event("load"));
  img.dataset.loaded = "fade";
  pass(FRAME);
  expect(page.holding).toHaveBeenLastCalledWith(false);
});
