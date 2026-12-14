// 新建文件夹的名字框和新行在同一层：缩进、折痕都跟下一层的文件夹一样（#1184）。
import { expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { WorkspacePane } from "./WorkspacePane";
import { directories, inA, loaded, names, props, section } from "./WorkspacePane.fixtures";

/** 名字框所在那一层列表的层级（`--depth`）。 */
const depthOf = (el: HTMLElement) => (el.closest("ul") as HTMLElement | null)?.style.getPropertyValue("--depth");

async function newFolderIn(local: Parameters<typeof inA>[0]) {
  fakeBackend.typed({ workspace_directories: directories, create_folder: "new" });
  await loaded(render(<WorkspacePane {...props} scope={inA(local)} />));
  fireEvent.click(within(section("A")).getByRole("button", { name: `${names.A} 的操作` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
  return within(section("A")).getByRole("textbox", { name: "新文件夹名称" });
}

it("在有子文件夹的文件夹里新建：名字框排在子文件夹那一层的最后", async () => {
  const input = await newFolderIn({ kind: "folderTree", id: "A-root" });
  const child = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  expect(input.closest("ul")).toBe(child.closest("ul"));
  expect(depthOf(input)).toBe("1");
});

it("在没有子文件夹的文件夹里新建：名字框在它下面新开的一层", async () => {
  const input = await newFolderIn({ kind: "folderTree", id: "A-child" });
  const parent = within(section("A")).getByRole("treeitem", { name: "动作" });
  expect(input.closest("ul")?.closest("li")).toBe(parent);
  expect(depthOf(input)).toBe("2");
});

it("在图库顶层新建：名字框不缩进", async () => {
  const input = await newFolderIn({ kind: "all" });
  expect(input.closest("ul")).toBeNull();
});
