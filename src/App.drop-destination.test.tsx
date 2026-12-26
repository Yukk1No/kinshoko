import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { backend, expandLibrary, library, sent } from "./App.fixtures";
import { dropFiles } from "./test/fileDrop";

afterEach(() => vi.unstubAllGlobals());

it("external files dropped on a sidebar folder use that folder without navigating or remembering it", async () => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  fireEvent.dragEnter(folder, { dataTransfer: { types: ["Files"] } });
  await dropFiles(folder.querySelector(".sidebar-count")!)(["D:\\image.png"]);
  const dialog = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain("人物");
  const start = within(dialog).getByRole("button", { name: "开始导入" });
  await waitFor(() => expect(start).toHaveProperty("disabled", false));
  fireEvent.click(start);
  await waitFor(() =>
    expect(sent("start_import")).toEqual([
      expect.objectContaining({
        libraryId: "L1",
        source: { paths: ["D:\\image.png"] },
        destination: { libraryId: "L1", folderId: "F1" },
      }),
    ]),
  );
  expect(sent("remember_import_destination")).toEqual([]);
  expect(folder.getAttribute("aria-current")).toBeNull();
});

it.each([
  { first: "文件夹", expected: "人物" },
  { first: "空白处", expected: "未归类" },
])("第一批的路径还没回来就拖第二批：先拖到$first的那批仍预填$expected", async ({ first, expected }) => {
  backend(library);
  render(<App />);
  await screen.findAllByRole("img");
  await expandLibrary();
  const folder = await screen.findByRole("button", { name: /人物.*1/ });
  const targets = first === "文件夹" ? [folder, window] : [window, folder];
  const [replyFirst, replySecond] = targets.map((target) => dropFiles(target));
  await replyFirst(["D:\\first.png"]);
  await replySecond(["D:\\second.png"]);
  const dialog = await screen.findByRole("dialog", { name: "导入图片" });
  expect(within(dialog).getByText("first.png")).toBeTruthy();
  expect(within(dialog).getByRole("combobox", { name: "文件夹" }).textContent).toContain(expected);
  expect(await screen.findByText("正在导入，结束后再拖进来")).toBeTruthy();
});
