// Eagle 智能文件夹转换报告的列表、设置入口与重新迁入后的转换（#1193）。
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { EagleSmartFolderReport } from "../bindings/EagleSmartFolderReport";
import type { ImportReport } from "../bindings/ImportReport";
import { reconvertEagleSmartFolders } from "../state/eagleSmartFolders";
import { fakeBackend } from "../test/backend";
import {
  EagleReportList,
  EagleSmartFolderEntry,
  EagleSmartFolderReportPage,
  EagleSmartFolderReports,
} from "./EagleSmartFolderReport";
import type { ImportCompletion } from "./importReceipts";
import { useEagleReconversion } from "./useEagleReconversion";

vi.mock("../state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const report = (over: Partial<EagleSmartFolderReport> = {}): EagleSmartFolderReport => ({
  sourceId: "S",
  externalId: "E",
  smartFolderId: "SF",
  name: "蓝发作品",
  sourceDeleted: false,
  issues: [
    {
      group: 0,
      rule: 2,
      loss: "unsupported",
      reason: "ambiguousTag",
      raw: { property: "tags", method: "union", value: ["蓝发"] },
    },
  ],
  ...over,
});
const library = (id: string, name: string) => ({ id, name, root: `C:/${id}` });

describe("报告列表", () => {
  it("一个图库时不写图库名；只有一组时只写第几条", () => {
    render(<EagleReportList groups={[{ library: library("a", "甲库"), reports: [report()] }]} safe={false} />);
    const list = screen.getByRole("list", { name: "条件不全的智能文件夹" });
    expect(screen.queryByRole("heading")).toBeNull();
    const row = within(list).getByText("蓝发作品").closest("li") as HTMLElement;
    expect(row.textContent).toContain("第 3 条");
    expect(row.textContent).not.toContain("组");
    expect(row.textContent).toContain("标签 任一项包含 蓝发");
    expect(row.textContent).toContain("图库里有几个同名标签，没有转换");
  });

  it("几个图库分开列；安全模式下不写标签名；Eagle 里删掉的标出来", () => {
    render(
      <EagleReportList
        groups={[
          { library: library("a", "甲库"), reports: [report()] },
          { library: library("b", "乙库"), reports: [report({ name: "旧收藏", sourceDeleted: true })] },
        ]}
        safe
      />,
    );
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["甲库", "乙库"]);
    const second = within(screen.getByRole("region", { name: "乙库" }));
    expect(second.getByText("Eagle 里已删除")).toBeTruthy();
    expect(screen.getAllByText("标签 任一项包含 1 个标签")).toHaveLength(2);
    expect(screen.queryByText(/蓝发$/)).toBeNull();
  });
});

describe("设置里的入口", () => {
  const serve = (reports: EagleSmartFolderReport[]) =>
    fakeBackend.typed({
      workspace_status: {
        revision: "r",
        libraries: [
          { library: library("a", "甲库"), unavailable: null },
          { library: library("off", "离线库"), unavailable: { code: "libraryOffline" } as never },
        ],
      },
      convert_eagle_smart_folders: () => reports,
    });

  /** 设置里的用法：入口和报告在同一个窗里换页；主窗口的提示一直在。 */
  function Settings() {
    const [open, setOpen] = useState(false);
    return (
      <>
        {open ? (
          <EagleSmartFolderReportPage safe onBack={() => setOpen(false)} />
        ) : (
          <EagleSmartFolderEntry safe onOpen={() => setOpen(true)} />
        )}
        <EagleSmartFolderReports safe hidden={false} />
      </>
    );
  }
  const notice = "1 个从 Eagle 迁入的智能文件夹条件不全";

  it("有条件不全的智能文件夹时出现，点“查看”在原处换成报告，不开对话框；离线的图库不转换", async () => {
    const backend = serve([report(), report({ externalId: "E2", smartFolderId: "SF2", issues: [] })]);
    render(<Settings />);
    const entry = (await screen.findByText("1 个条件不全")).closest("li")!;
    fireEvent.click(within(entry).getByRole("button", { name: "查看" }));
    const page = await screen.findByRole("region", { name: "条件不全的智能文件夹" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(page).getByRole("list", { name: "条件不全的智能文件夹" }).className).toBe("k-list k-tray");
    const back = within(page).getByRole("button", { name: "返回通用" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(await screen.findByText("1 个条件不全")).toBeTruthy();
    expect(backend.calls("convert_eagle_smart_folders").map((call) => call.args)).toEqual([
      { libraryId: "a", enabled: true },
    ]);
  });

  it("从设置看过就算看过：主窗口的提示收起，重开后也不再出现", async () => {
    serve([report()]);
    const { unmount } = render(<Settings />);
    await screen.findByText(notice);
    const entry = screen.getByText("1 个条件不全").closest("li")!;
    fireEvent.click(within(entry).getByRole("button", { name: "查看" }));
    await waitFor(() => expect(screen.queryByText(notice)).toBeNull());
    unmount();
    render(<Settings />);
    await screen.findByText("1 个条件不全");
    expect(screen.queryByText(notice)).toBeNull();
  });

  it("都照原样转换时不出现", async () => {
    const backend = serve([report({ issues: [] })]);
    render(<EagleSmartFolderEntry safe onOpen={() => {}} />);
    await waitFor(() => expect(backend.calls("convert_eagle_smart_folders")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
  });
});

describe("常驻提示", () => {
  it("关掉提示后，同样个数但换了一份没看过的报告：再提示", async () => {
    let issues = report().issues;
    fakeBackend.typed({
      workspace_status: { revision: "r", libraries: [{ library: library("a", "甲库"), unavailable: null }] },
      convert_eagle_smart_folders: () => [report({ issues })],
    });
    render(<EagleSmartFolderReports safe hidden={false} />);
    const notice = "1 个从 Eagle 迁入的智能文件夹条件不全";
    await screen.findByText(notice);
    fireEvent.click(screen.getByRole("button", { name: "关闭提示", hidden: true }));
    await waitFor(() => expect(screen.queryByText(notice)).toBeNull());

    issues = [{ ...issues[0]!, raw: { property: "tags", method: "union", value: ["红发"] } }];
    act(() => reconvertEagleSmartFolders("a"));
    expect(await screen.findByText(notice)).toBeTruthy();
  });
});

describe("读不出", () => {
  it("转换失败只记一次运行日志、不弹提示；成功后再失败又记一次", async () => {
    let fail = true;
    const backend = fakeBackend.typed({
      workspace_status: { revision: "r", libraries: [{ library: library("a", "甲库"), unavailable: null }] },
      convert_eagle_smart_folders: () => (fail ? Promise.reject({ code: "io", detail: null }) : []),
    });
    backend.on("log_frontend", () => null);
    const logged = () =>
      backend
        .calls("log_frontend")
        .filter((call) => String(call.args.message).startsWith("convert Eagle smart folders"));
    render(<EagleSmartFolderReports safe hidden={false} />);
    await waitFor(() => expect(logged()).toHaveLength(1));
    expect(document.querySelector(".k-toast")).toBeNull();

    fail = false;
    act(() => reconvertEagleSmartFolders("a"));
    await waitFor(() => expect(backend.calls("convert_eagle_smart_folders")).toHaveLength(2));
    fail = true;
    act(() => reconvertEagleSmartFolders("a"));
    await waitFor(() => expect(logged()).toHaveLength(2));
  });
});

describe("重新迁入", () => {
  const completion = (taskId: string, fromEagle: boolean): ImportCompletion => ({
    taskId,
    libraryId: "a",
    report: { fromEagle } as ImportReport,
    settled: true,
    warnings: [],
  });

  it("Eagle 迁入结束后重新转换那个图库，每个任务一次；别的导入不转换", async () => {
    const backend = fakeBackend.typed({
      workspace_status: { revision: "r", libraries: [{ library: library("a", "甲库"), unavailable: null }] },
      convert_eagle_smart_folders: () => [],
    });
    render(<EagleSmartFolderReports safe hidden />);
    await waitFor(() => expect(backend.calls("convert_eagle_smart_folders")).toHaveLength(1));

    const { rerender } = renderHook((list: ImportCompletion[]) => useEagleReconversion(list), {
      initialProps: [completion("plain", false)],
    });
    rerender([completion("plain", false), completion("eagle", true)]);
    await waitFor(() => expect(backend.calls("convert_eagle_smart_folders")).toHaveLength(2));
    rerender([completion("plain", false), completion("eagle", true)]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(backend.calls("convert_eagle_smart_folders")).toHaveLength(2);
  });
});
