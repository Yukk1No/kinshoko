import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeldWall, HOLD_LIMIT_MS, IMAGE_LIMIT_MS } from "./HeldWall";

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

type State = { view: string; ready: boolean; empty?: boolean; loaded?: boolean; safe?: boolean };

function start(first: State) {
  let state = first;
  const ui = () => (
    <div>
      <HeldWall viewKey={state.view} ready={state.ready} resetKey={state.safe ?? false} />
      <div key={state.view} data-wall-scroller="">
        {state.ready && state.empty && <p>还没有图</p>}
        {state.ready && !state.empty && (
          <div className="card" data-id={state.view} data-wall-item={state.view}>
            {state.view}
            <img alt="" data-loaded={(state.loaded ?? true) ? "" : undefined} />
          </div>
        )}
      </div>
    </div>
  );
  const { rerender, container, unmount } = render(ui());
  const layer = container.querySelector<HTMLElement>(".wall-held")!;
  return {
    layer,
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
  expect(page.layer.textContent).toBe("人物");
  expect((page.layer.firstChild as HTMLElement).scrollTop).toBe(240);
  expect(page.layer.querySelector("[data-id], [data-wall-item], [data-wall-scroller]")).toBeNull();
  expect(page.layer.dataset.over).toBe("");
  page.set({ ready: true });
  pass(FRAME);
  expect(page.layer.dataset.fading).toBe("");
  pass(119);
  expect(page.layer.textContent).toBe("人物");
  pass(1);
  expect(page.layer.textContent).toBe("");
});

it("结果到了、缩略图还没到时再等一会儿，不一直等", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  page.set({ ready: true, loaded: false });
  pass(IMAGE_LIMIT_MS - 2 * FRAME);
  expect(page.layer.dataset.fading).toBeUndefined();
  pass(3 * FRAME);
  expect(page.layer.dataset.fading).toBe("");
});

it("新结果迟迟不到时不再留旧图", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  pass(HOLD_LIMIT_MS - 1);
  expect(page.layer.dataset.fading).toBeUndefined();
  pass(1);
  expect(page.layer.dataset.fading).toBe("");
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
  expect(page.layer.textContent).toBe("人物");
  page.set({ ready: true });
  pass(FRAME);
  page.set({ view: "场景", ready: false });
  expect(page.layer.textContent).toBe("道具");
  expect(page.layer.dataset.fading).toBeUndefined();
});

it("开关安全模式时当场收掉", () => {
  const page = start({ view: "人物", ready: true });
  page.set({ view: "场景", ready: false });
  page.set({ safe: true });
  expect(page.layer.textContent).toBe("");
  page.set({ ready: true });
  page.set({ view: "道具", ready: false, safe: false });
  expect(page.layer.textContent).toBe("");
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
