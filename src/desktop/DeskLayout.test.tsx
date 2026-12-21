import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { DeskLayoutPreview } from "../bindings/DeskLayoutPreview";
import { fakeBackend } from "../test/backend";
import { pushStateChanged } from "../test/stateChanged";
import { DeskLayout } from "./DeskLayout";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);
afterAll(() => {
  vi.unstubAllGlobals();
});

const column = (x: number) => [50, 180].map((y) => ({ x, y, width: 100, height: 100 }));
const preview: DeskLayoutPreview = {
  token: "offer",
  width: 800,
  height: 600,
  left: column(18),
  right: column(682),
  current: column(350),
  restore: column(200),
};

function open() {
  render(<DeskLayout groupId="g" />);
  fireEvent.click(screen.getByRole("button", { name: "排布钉图" }));
}

it("不从界面传坐标。只预览不提交，位置未确认时在浮层里列出编号，不挡住按钮", async () => {
  const backend = fakeBackend.typed({
    preview_desk_layout: preview,
    place_desk_layout: { kind: "unconfirmed", positions: [2] },
  });
  open();
  const left = await screen.findByRole("button", { name: "靠左排" });
  fireEvent.pointerEnter(left);
  expect(backend.calls("place_desk_layout")).toHaveLength(0);
  fireEvent.click(left);
  const problem = await screen.findByRole("alert");
  expect(problem.textContent).toContain("第 2 张");
  expect(problem.closest(".desk-layout")).not.toBeNull();
  expect(backend.calls("place_desk_layout").map(({ args }) => args)).toEqual([
    { groupId: "g", token: "offer", action: "left" },
  ]);
  expect(await screen.findByRole("button", { name: "靠右排" })).toBeTruthy();
});

it("安全模式重读期间撤下上次的预览和还原，失效后也不能点旧坐标", async () => {
  const backend = fakeBackend.typed({ preview_desk_layout: preview });
  open();
  await screen.findByRole("button", { name: "还原排布" });
  let resolve!: () => void;
  backend.on(
    "preview_desk_layout",
    () =>
      new Promise<DeskLayoutPreview | null>((done) => {
        resolve = () => done(null);
      }),
  );
  await act(async () => {
    await pushStateChanged(["safe-mode"]);
  });
  await waitFor(() => expect(screen.queryByRole("button", { name: "还原排布" })).toBeNull());
  expect(document.querySelector(".desk-screen")).toBeNull();
  await act(async () => resolve());
  const retry = await screen.findByRole("button", { name: "重试" });
  backend.on("preview_desk_layout", { ...preview, token: "fresh", restore: null });
  fireEvent.click(retry);
  await screen.findByRole("button", { name: "靠右排" });
  expect(screen.queryByRole("button", { name: "还原排布" })).toBeNull();
  expect(backend.calls("place_desk_layout")).toHaveLength(0);
});

it("预览读取失败只报一次，重试后只提交新凭据，旧凭据过期不会自动再排一次", async () => {
  const backend = fakeBackend.typed({
    preview_desk_layout: () => Promise.reject({ code: "captureSourceChanged" }),
    place_desk_layout: { kind: "stale" },
  });
  open();
  await screen.findByRole("alert");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "靠左排" })).toBeNull();
  backend.on("preview_desk_layout", preview);
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  const right = await screen.findByRole("button", { name: "靠右排" });
  backend.on("preview_desk_layout", { ...preview, token: "fresh", restore: null });
  fireEvent.click(right);
  expect((await screen.findByRole("alert")).textContent).toContain("请重新选择");
  expect(await screen.findByRole("button", { name: "靠左排" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "还原排布" })).toBeNull();
  expect(backend.calls("place_desk_layout")).toHaveLength(1);
});
