// #1194：导出前取消备注或来源链接时，用到它们的智能文件夹这次不带，预览里写明有几个。
// 智能文件夹在 S7 打开开关前对画师不可见，这行说明也挡在开关后。
import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { ShareExportDialog } from "./ShareExportDialog";

const gate = vi.hoisted(() => ({ visible: true }));
vi.mock("../state/smartFolders", () => ({
  get SMART_FOLDERS_VISIBLE() {
    return gate.visible;
  },
}));

beforeEach(() => {
  gate.visible = true;
  fakeBackend.typed({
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

it("取消备注或来源链接后，预览写明有几个智能文件夹这次不带", async () => {
  await open();
  expect(screen.queryByText(/个智能文件夹/)).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "备注" }));
  expect(screen.getByText("2 个智能文件夹用到它们，这次不带")).toBeTruthy();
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
});
