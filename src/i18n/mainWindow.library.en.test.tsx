import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { i18n } from ".";
import { PermanentDeleteConfirm } from "../library/PermanentDeleteConfirm";
import { LibraryPicker } from "../library/LibraryPicker";
import { CreateLibrary } from "../library/CreateLibrary";
import { WorkspacePane } from "../library/WorkspacePane";
import { TagGroupPicker } from "../search/TagGroupPicker";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import { expectNoChinese } from "../test/noChinese";
import { fakeBackend } from "../test/backend";

// 英文界面下首次启动、资料库侧栏与标签分组栏没有中文界面文案（#356）；图库名、文件夹名与标签名是画师的数据。
beforeEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});
afterEach(async () => {
  await act(async () => {});
  await act(async () => {
    await i18n.changeLanguage("zh-CN");
  });
});
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const registrations = ["A", "B"].map((id) => ({
  library: { id, name: `库${id}`, root: `D:\\${id}` },
  unavailable: null as import("../bindings/CommandError").CommandError | null,
}));
const forest = (): WorkspaceDirectories => ({
  status: { revision: "r", libraries: registrations },
  registrationOrder: ["A", "B"],
  providers: registrations.map((registration) => ({
    registration,
    unassigned: 1,
    descendants: {},
    sidebar: {
      all: 3,
      trash: 2,
      folders: [
        {
          id: `${registration.library.id}-f`,
          name: "人物",
          count: 1,
          children: [{ id: `${registration.library.id}-c`, name: "动作", count: 1, children: [] }],
        },
      ],
    },
  })),
});
const data = ["库A", "库B", "人物", "动作", "眼睛", "蓝瞳"];

describe("英文界面：首次启动", () => {
  it("欢迎页与新建图库", async () => {
    fakeBackend.typed({ registered_libraries: [] });
    render(<LibraryPicker layout="inline" onChanged={vi.fn()} onCreate={vi.fn()} />);
    await settle();
    expect(screen.getByRole("heading", { name: "Welcome to Kinshoko" })).toBeTruthy();
    expectNoChinese(document.body);
    cleanup();
    render(<CreateLibrary onCreated={vi.fn()} onBack={vi.fn()} backLabel="Back" />);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("My references");
    expectNoChinese(document.body);
  });
});

describe("英文界面：资料库与文件夹树", () => {
  it("查找范围、图库标题、文件夹、未归类与回收站", async () => {
    fakeBackend.typed({ workspace_directories: forest() });
    render(
      <WorkspacePane
        status={{ revision: "r", libraries: registrations }}
        scope={{ kind: "library", libraryId: "A", scope: { kind: "folder", id: "A-f" } }}
        safeMode
        reloadKey={0}
        onScope={vi.fn()}
        onError={vi.fn()}
      />,
    );
    await settle();
    await settle();
    expect(screen.getByRole("button", { name: "库A (3 images)" })).toBeTruthy();
    expectNoChinese(document.body, data);
    fireEvent.click(screen.getByRole("button", { name: "Actions for 库A" }));
    expect(await screen.findByRole("menuitem", { name: "Remove from list" })).toBeTruthy();
    expectNoChinese(document.body, data);
  });

  it("管理图库", async () => {
    fakeBackend.typed({ registered_libraries: registrations });
    render(<LibraryPicker onChanged={vi.fn()} onCreate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open, create or manage libraries" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Manage libraries" }));
    expect(await screen.findByRole("button", { name: "Remove 库A" })).toBeTruthy();
    expectNoChinese(document.body, data);
  });
});

describe("英文界面：标签分组", () => {
  it("分组与任一成员", async () => {
    fakeBackend.typed({
      tag_groups: [
        {
          id: "g",
          name: "眼睛",
          namespace: null,
          tags: [
            { tag: { id: "t", name: "蓝瞳", namespace: "general", untranslated: false, hasExternal: false }, count: 2 },
          ],
        },
      ],
    });
    render(
      <TagGroupPicker
        libraryId="lib"
        safe={false}
        generation={0}
        input={{ conditions: [], exact: false }}
        onChange={vi.fn()}
        onError={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Tag groups" }));
    expect(await screen.findByRole("button", { name: "Search for any tag in “眼睛”" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit groups" })).toBeTruthy();
    expectNoChinese(document.body, data);
  });
});

it.each([1, 12])("uses the preview count for deletion and missing images (%i)", async (count) => {
  const imageIds = Array.from({ length: count }, (_, i) => String(i));
  fakeBackend.typed({
    preview_permanent_delete: { imageIds, groups: [{ groupId: "g", name: "Hands", imageIds }], token: "ok" },
  });
  render(<PermanentDeleteConfirm libraryId="A" ids={imageIds} onCancel={vi.fn()} onDone={vi.fn()} onError={vi.fn()} />);
  const images = count === 1 ? "1 image" : "12 images";
  expect(await screen.findByRole("button", { name: `Permanently delete ${images}` })).toBeTruthy();
  expect(screen.getByText(`${images} missing`)).toBeTruthy();
});
