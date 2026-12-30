// #1194：导出前取消备注或来源链接时，用到它们的智能文件夹这次不带，预览里写明有几个。
// 这行说明挂在智能文件夹的开关上：开关关着时不显示。
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { errorText } from "../ipc/commandError";
import * as sharePackage from "../ipc/sharePackage";
import { fakeBackend } from "../test/backend";
import { ShareExportDialog } from "./ShareExportDialog";

const gate = vi.hoisted(() => ({ visible: true }));
vi.mock("../state/smartFolders", () => ({
  get SMART_FOLDERS_VISIBLE() {
    return gate.visible;
  },
}));

let fake: ReturnType<typeof fakeBackend.typed>;

beforeEach(() => {
  gate.visible = true;
  fake = fakeBackend.typed({
    share_export_preview: () => ({
      libraryName: "人物参考",
      imageCount: 3,
      totalBytes: 1024,
      skippedSections: [],
      smartFolderNeeds: [
        { notes: true, sourceLinks: true },
        { notes: true, sourceLinks: true },
        { notes: false, sourceLinks: true },
      ],
    }),
  });
});

async function open() {
  render(<ShareExportDialog libraryId="A" libraryName="人物参考" onClose={() => {}} onDone={() => {}} />);
  await act(async () => {});
}

it.each([0, 3])("导出 %i 张时都说明整库范围，不探查隐藏图片", async (imageCount) => {
  fake.on("share_export_preview", {
    libraryName: "人物参考",
    imageCount,
    totalBytes: 1024,
    skippedSections: [],
    smartFolderNeeds: [],
  });
  await open();
  const scope = screen.getByText("如有安全模式隐藏的图片，也会导出");
  // 对象与范围在摘要块里；隐私提醒单独成一条，不混在事实里。
  expect(scope.closest(".k-risk-note")).toBeTruthy();
  expect(scope.closest(".k-object-summary")).toBeNull();
  expect(screen.getByText("不导出回收站里的图片").closest(".k-object-summary")?.textContent).toContain("人物参考");
  fireEvent.click(screen.getByRole("checkbox", { name: "备注" }));
  expect(screen.getByRole("checkbox", { name: "来源链接" }).getAttribute("aria-checked")).toBe("true");
  expect(scope.isConnected).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(fake.calls("share_export_preview")).toHaveLength(1);
  expect(fake.calls("safe_mode")).toHaveLength(0);
  expect(fake.calls("pick_share_export_path")).toHaveLength(0);
  expect(fake.calls("export_share_package")).toHaveLength(0);
});

it.each(["失败前", "重试后"])("进度监听在%s注册完，导出重试都不受旧回调影响且只退订一次", async (when) => {
  const registration = Promise.withResolvers<() => void>();
  const stopFirst = vi.fn();
  const stopSecond = vi.fn();
  const listen = vi
    .spyOn(sharePackage, "onSharePackageProgress")
    .mockReturnValueOnce(registration.promise)
    .mockResolvedValueOnce(stopSecond);
  onTestFinished(() => listen.mockRestore());
  fake.on("pick_share_export_path", "E:/参考.ksk");
  await open();

  async function start() {
    const writing = Promise.withResolvers<null>();
    fake.on("export_share_package", () => writing.promise);
    fireEvent.click(screen.getByRole("button", { name: "选择位置…" }));
    await act(async () => {});
    const operationId = fake.calls("export_share_package").at(-1)?.args.operationId as string;
    const [deliver] = listen.mock.calls[listen.mock.calls.length - 1];
    return { writing, operationId, deliver };
  }

  const bar = () => (screen.getByRole("progressbar") as HTMLProgressElement).value;
  fireEvent.click(screen.getByRole("checkbox", { name: "备注" }));
  const first = await start();
  if (when === "失败前") await act(async () => registration.resolve(stopFirst));
  await act(async () => first.writing.reject({ code: "fileWriteFailed", detail: "E:" }));
  expect(screen.getByRole("alert")).toBeTruthy();
  const second = await start();
  for (const { args } of fake.calls("export_share_package")) {
    expect(args).toMatchObject({
      libraryId: "A",
      path: "E:/参考.ksk",
      options: { includeNotes: false, includeSourceLinks: true },
    });
  }
  expect(second.operationId).not.toBe(first.operationId);
  expect(bar()).toBe(0);
  const progress = { doneBytes: 512, totalBytes: 1024, doneFiles: 1, totalFiles: 3 };
  const old = { action: "export", operationId: first.operationId, progress } as const;
  act(() => first.deliver(old));
  expect(bar()).toBe(0);
  act(() => second.deliver(old));
  expect(bar()).toBe(0);
  if (when === "重试后") await act(async () => registration.resolve(stopFirst));
  expect(stopFirst).toHaveBeenCalledTimes(1);
  act(() => second.deliver({ ...old, operationId: second.operationId, progress: { ...progress, doneBytes: 768 } }));
  expect(bar()).toBe(75);
  await act(async () => second.writing.resolve(null));
  expect(stopSecond).toHaveBeenCalledTimes(1);
});

it("取消备注或来源链接后，预览写明有几个智能文件夹这次不带", async () => {
  await open();
  expect(screen.queryByText(/个智能文件夹/)).toBeNull();
  expect(screen.queryByText("里面留下的会移到上一层")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "备注" }));
  expect(screen.getByText("2 个智能文件夹用到它们，这次不带")).toBeTruthy();
  expect(screen.getByText("里面留下的会移到上一层")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "来源链接" }));
  expect(screen.getByText("3 个智能文件夹用到它们，这次不带")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "备注" }));
  expect(screen.getByText("3 个智能文件夹用到它们，这次不带")).toBeTruthy();
});

it("开关关着时不显示智能文件夹的说明", async () => {
  gate.visible = false;
  await open();
  fireEvent.click(screen.getByRole("checkbox", { name: "备注" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "来源链接" }));
  expect(screen.queryByText(/个智能文件夹/)).toBeNull();
  expect(screen.queryByText("里面留下的会移到上一层")).toBeNull();
});

it("换图库后旧预览不能放行导出，预览失败也不能提交", async () => {
  const dialog = (libraryId: string) => (
    <ShareExportDialog libraryId={libraryId} libraryName="人物参考" onClose={() => {}} onDone={() => {}} />
  );
  const { rerender } = render(dialog("A"));
  const choose = () => screen.getByRole<HTMLButtonElement>("button", { name: "选择位置…" });
  await act(async () => {});
  expect(choose().disabled).toBe(false);
  const pending = Promise.withResolvers<never>();
  fake.on("share_export_preview", () => pending.promise);
  rerender(dialog("B"));
  expect(choose().disabled).toBe(true);
  await act(async () => pending.reject({ code: "fileWriteFailed", detail: "E:" }));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(choose().disabled).toBe(true);
});

it("取消导出失败时显示原因并允许重试，写入结束前不能重新导出", async () => {
  const listen = vi.spyOn(sharePackage, "onSharePackageProgress").mockResolvedValue(() => {});
  onTestFinished(() => listen.mockRestore());
  const writing = Promise.withResolvers<null>();
  const cancel = Promise.withResolvers<null>();
  fake.on("pick_share_export_path", "E:/参考.ksk");
  fake.on("export_share_package", () => writing.promise);
  fake.on("cancel_share_package", () => cancel.promise);
  await open();
  const choose = screen.getByRole<HTMLButtonElement>("button", { name: "选择位置…" });
  fireEvent.click(choose);
  fireEvent.click(await screen.findByRole("button", { name: "取消导出" }));
  const pending = () => screen.getByRole<HTMLButtonElement>("button", { name: "正在取消…" });
  expect(pending().disabled).toBe(true);
  fireEvent.click(pending());
  expect(fake.calls("cancel_share_package")).toHaveLength(1);
  const failure = { code: "fileWriteFailed", detail: "E:" };
  await act(async () => cancel.reject(failure));
  expect(screen.getByRole("alert").textContent).toBe(`无法取消：${errorText(failure)}`);
  expect(choose.disabled).toBe(true);
  expect(screen.getByRole("progressbar")).toBeTruthy();
  fake.on("cancel_share_package", null);
  fireEvent.click(screen.getByRole("button", { name: "取消导出" }));
  await act(async () => {});
  expect(screen.queryByRole("alert")).toBeNull();
  expect(pending().disabled).toBe(true);
  expect(fake.calls("cancel_share_package")).toHaveLength(2);
  await act(async () => writing.reject({ code: "fileExportCancelled" }));
  expect(choose.disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("picker lock prevents duplicate exports and releases on cancellation", async () => {
  const pick = Promise.withResolvers<string | null>();
  fake.on("pick_share_export_path", () => pick.promise);
  await open();
  const choose = screen.getByRole("button", { name: "选择位置…" });
  await act(async () => {
    fireEvent.click(choose);
    fireEvent.click(choose);
  });
  await act(async () => pick.resolve(null));
  expect(fake.calls("pick_share_export_path")).toHaveLength(1);
  expect(choose.matches(":disabled")).toBe(false);
  expect(fake.calls("export_share_package")).toHaveLength(0);
});
