// 图库文件的导入确认：位置预填与更换、写入进度、取消与失败，与导出、新建图库共用同一套写法。
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { errorText } from "../ipc/commandError";
import * as sharePackage from "../ipc/sharePackage";
import { fakeBackend } from "../test/backend";
import { SaveDestinationProvider } from "./SaveDestination";
import { ShareImportDialog } from "./ShareImportDialog";
import { useSaveMemory } from "./workspaceDirectoriesMirror";

const NO_MEMORY = {
  importDestination: null,
  newLibraryParent: null,
  pixivDestination: null,
  subscriptionDestination: null,
  captureDestination: null,
};
let fake: ReturnType<typeof fakeBackend.typed>;
const listenProgress = () => vi.spyOn(sharePackage, "onSharePackageProgress").mockResolvedValue(() => {});
let progress: ReturnType<typeof listenProgress>;

beforeEach(() => {
  fake = fakeBackend.typed({
    save_memory: NO_MEMORY,
    remember_new_library_parent: null,
    inspect_share_package: {
      packageId: "preview-A",
      libraryName: "参考",
      imageCount: 1,
      totalBytes: 1024,
      skippedSections: [],
      smartFolderNeeds: [],
    },
    suggest_share_library_name: "参考 2",
    pictures_folder: "D:\\图片",
    cancel_share_package: null,
  });
  progress = listenProgress();
  onTestFinished(() => progress.mockRestore());
});

function Remembered() {
  return <output aria-label="记住的位置">{useSaveMemory().value?.newLibraryParent ?? ""}</output>;
}

function dialog(path: string, onDone = vi.fn()) {
  return (
    <SaveDestinationProvider safe>
      <ShareImportDialog path={path} onClose={() => {}} onDone={onDone} />
      <Remembered />
    </SaveDestinationProvider>
  );
}

async function open(onDone = vi.fn()) {
  const shown = render(dialog("E:\\分享.ksk", onDone));
  await waitFor(() => expect(start().disabled).toBe(false));
  return { ...shown, onDone };
}
const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "导入为新图库" });
const remembered = () => screen.getByRole("status", { name: "记住的位置", hidden: true }).textContent;

/** 点“导入为新图库”，停在写入中。 */
async function importing() {
  const writing = Promise.withResolvers<{ id: string; name: string; root: string }>();
  fake.on("import_share_package", () => writing.promise);
  fireEvent.click(start());
  await act(async () => {});
  const args = fake.calls("import_share_package").at(-1)!.args as {
    path: string;
    parent: string;
    name: string;
    operationId: string;
  };
  return { writing, args, deliver: progress.mock.calls.at(-1)![0] };
}

it("位置预填图片文件夹；更换后按新位置导入，并记住这次亲手选的", async () => {
  const { onDone } = await open();
  expect(screen.getByText("D:\\图片\\参考 2")).toBeTruthy();
  fake.on("pick_folder", "E:\\画集");
  fireEvent.click(screen.getByRole("button", { name: "更换存放位置" }));
  await screen.findByText("E:\\画集\\参考 2");
  // 选完后焦点回到选择按钮，键盘可以接着走。
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "更换存放位置" }));

  const { writing, args } = await importing();
  expect(args).toMatchObject({ path: "E:\\分享.ksk", packageId: "preview-A", parent: "E:\\画集", name: "参考 2" });
  await act(async () => writing.resolve({ id: "N", name: "参考 2", root: "E:\\画集\\参考 2" }));
  expect(onDone).toHaveBeenCalledWith("已导入为新图库：参考 2");
  expect(fake.calls("remember_new_library_parent").map((call) => call.args)).toEqual([{ parent: "E:\\画集" }]);
  // 同一次运行里接着新建图库，预填的就是刚选的位置。
  await waitFor(() => expect(remembered()).toBe("E:\\画集"));
});

it("没有亲手选过位置时，导入后不记位置", async () => {
  await open();
  const { writing } = await importing();
  await act(async () => writing.resolve({ id: "N", name: "参考 2", root: "D:\\图片\\参考 2" }));
  expect(fake.calls("remember_new_library_parent")).toEqual([]);
});

it("写入时只认这一次导入的进度，可以取消；取消不当失败报", async () => {
  await open();
  const { writing, args, deliver } = await importing();
  const bar = screen.getByRole<HTMLProgressElement>("progressbar", { name: "导入进度" });
  expect(screen.getByText("正在核对…")).toBeTruthy();
  const at = { doneBytes: 512, totalBytes: 1024, doneFiles: 1, totalFiles: 2 };
  act(() => deliver({ action: "import", operationId: "别的", progress: at }));
  act(() => deliver({ action: "export", operationId: args.operationId, progress: at }));
  expect(bar.value).toBe(0);
  act(() => deliver({ action: "import", operationId: args.operationId, progress: at }));
  expect(bar.value).toBe(50);

  fireEvent.click(screen.getByRole("button", { name: "取消导入" }));
  await act(async () => {});
  const cancelling = screen.getByRole<HTMLButtonElement>("button", { name: "正在取消…" });
  expect(cancelling.disabled).toBe(true);
  fireEvent.click(cancelling);
  expect(start().disabled).toBe(true);
  expect(bar.isConnected).toBe(true);
  expect(fake.calls("cancel_share_package").map((call) => call.args)).toEqual([{ operationId: args.operationId }]);
  await act(async () => writing.reject({ code: "fileExportCancelled" }));
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(start().disabled).toBe(false);
});

it("导入失败时留在对话框里写明原因，可以再试", async () => {
  await open();
  const { writing } = await importing();
  await act(async () => writing.reject({ code: "fileWriteFailed", detail: "E:" }));
  expect(screen.getByRole("alert").textContent).not.toBe("");
  expect(start().disabled).toBe(false);
  await importing();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("进度监听还没注册完就关掉，注册完后照样退订", async () => {
  const registration = Promise.withResolvers<() => void>();
  progress.mockReturnValue(registration.promise);
  const { unmount } = await open();
  await importing();
  unmount();
  const stop = vi.fn();
  await act(async () => registration.resolve(stop));
  expect(stop).toHaveBeenCalledTimes(1);
});

const nameField = () => screen.getByRole<HTMLInputElement>("textbox");
const edit = (value: string) => fireEvent.change(nameField(), { target: { value } });

async function pendingSuggestion() {
  const suggestion = Promise.withResolvers<string>();
  fake.on("suggest_share_library_name", () => suggestion.promise);
  const shown = render(dialog("A.ksk"));
  await waitFor(() => expect(nameField().disabled).toBe(false));
  expect(fake.calls("suggest_share_library_name").at(-1)?.args).toEqual({ base: "参考" });
  return { ...shown, suggestion };
}

it("建议名晚到，导入仍用手填的名称", async () => {
  const { suggestion } = await pendingSuggestion();
  edit(" 手填 ");
  await act(async () => suggestion.resolve("参考 2"));
  expect(nameField().value).toBe(" 手填 ");
  expect((await importing()).args).toMatchObject({ path: "A.ksk", parent: "D:\\图片", name: "手填" });
});

it("手填后清空，建议名晚到也不再填入", async () => {
  const { suggestion } = await pendingSuggestion();
  edit("手填");
  edit("");
  await act(async () => suggestion.resolve("参考 2"));
  expect(nameField().value).toBe("");
  expect(start().disabled).toBe(true);
});

it("读取建议名失败时提示原因，保留手填名称并可提交", async () => {
  const { suggestion } = await pendingSuggestion();
  edit("手填");
  const failure = { code: "fileWriteFailed", detail: "E:" };
  await act(async () => suggestion.reject(failure));
  expect(screen.getByRole("alert").textContent).toBe(errorText(failure));
  expect(nameField().value).toBe("手填");
  expect((await importing()).args).toMatchObject({ path: "A.ksk", name: "手填" });
});

it("换同名包时清掉草稿，忽略前一个包的建议；重开同一路径重新读取", async () => {
  const { suggestion, rerender, unmount } = await pendingSuggestion();
  edit("旧草稿");
  fake.on("suggest_share_library_name", "参考 3");
  rerender(dialog("B.ksk"));
  expect(start().disabled).toBe(true);
  await screen.findByDisplayValue("参考 3");
  await act(async () => suggestion.resolve("参考 2"));
  expect(nameField().value).toBe("参考 3");
  edit("新草稿");
  unmount();
  fake.on("suggest_share_library_name", "参考 4");
  render(dialog("B.ksk"));
  await screen.findByDisplayValue("参考 4");
  expect((await importing()).args).toMatchObject({ path: "B.ksk", name: "参考 4" });
});

it.each([
  { sections: ["smartFolders"], warning: "智能文件夹不会导入" },
  { sections: ["futureInternal"], warning: "部分内容不会导入" },
  { sections: ["smartFolders", "futureInternal"], warning: "智能文件夹等部分内容不会导入" },
])("跳过 $sections 时不展示内部段名", async ({ sections, warning }) => {
  fake.on("inspect_share_package", () => ({
    packageId: "p",
    libraryName: "参考",
    imageCount: 1,
    totalBytes: 100,
    skippedSections: sections,
    smartFolderNeeds: [],
  }));
  await open();
  expect(screen.getByText(warning)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/smartFolders|futureInternal/);
});

it("上次取消请求的失败晚于下一次导入，不干扰新任务", async () => {
  const cancel = Promise.withResolvers<null>();
  fake.on("cancel_share_package", () => cancel.promise);
  await open();
  const first = await importing();
  fireEvent.click(screen.getByRole("button", { name: "取消导入" }));
  await act(async () => first.writing.reject({ code: "fileExportCancelled" }));
  const second = await importing();
  await act(async () => cancel.reject({ code: "fileWriteFailed", detail: "E:" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "取消导入" }).disabled).toBe(false);
  await act(async () => second.writing.reject({ code: "fileExportCancelled" }));
});

it("coalesces same-turn import and cancel clicks", async () => {
  await open();
  const writing = Promise.withResolvers<{ id: string; name: string; root: string }>();
  fake.on("import_share_package", () => writing.promise);
  const twice = async (button: HTMLElement) => {
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
  };
  await twice(start());
  await twice(screen.getByRole("button", { name: "取消导入" }));
  await act(async () => writing.reject({ code: "fileExportCancelled" }));
  expect(fake.calls("import_share_package")).toHaveLength(1);
  expect(fake.calls("cancel_share_package")).toHaveLength(1);
  expect(start().disabled).toBe(false);
});
