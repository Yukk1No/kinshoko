import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { fakeBackend, type TypedReplies } from "../test/backend";
import { GuideOpening } from "./GuideOpening";

const library = { id: "L", name: "Kinshoko", root: "D:/图/Kinshoko" };
beforeEach(() => localStorage.clear());

function open(replies: TypedReplies = {}) {
  const backend = fakeBackend.typed({
    pictures_folder: "D:/图",
    create_library: library as never,
    update_guide: { shouldOpen: false, dismissed: true, steps: [] },
    ...replies,
  } as TypedReplies);
  const onCreated = vi.fn();
  render(<GuideOpening onCreated={onCreated} />);
  return { onCreated, calls: () => backend.calls().map((one) => one.command) };
}
const press = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await screen.findByText("换个位置");
  fireEvent.click(button);
};

it("开始教程：建好图库就进去，什么设置也不写", async () => {
  const { onCreated, calls } = open();
  await press("开始教程");
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(library));
  expect(calls().filter((one) => /setting|guide/.test(one))).toEqual([]);
});

it("跳过教程：先记下不看再进图库，绝不碰开机启动", async () => {
  const { onCreated, calls } = open();
  await press("跳过教程");
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(library));
  expect(calls().filter((one) => /setting|guide/.test(one))).toEqual(["update_guide"]);
});

it("建不了图库时就地写明原因，两个按钮还能再点", async () => {
  const { onCreated } = open({
    create_library: () => Promise.reject({ code: "unexpected", args: {}, message: "x" }),
  } as TypedReplies);
  await press("开始教程");
  expect((await screen.findByRole("alert")).textContent).toMatch(/^无法新建图库：/);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "开始教程" }).disabled).toBe(false);
  expect(onCreated).not.toHaveBeenCalled();
});

it("去开已有的图库时让出整页，能再回来", async () => {
  open();
  await press("打开已有的图库");
  expect(screen.queryByRole("button", { name: "开始教程" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回教程" }));
  expect(screen.getByRole("button", { name: "开始教程" })).toBe(document.activeElement);
});
