import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PIN_LIMIT, staggeredPins } from "./useWallActions";
import { api, backend, calls, card, Harness, named, setupWallActions } from "./useWallActions.fixtures";

setupWallActions();

it("多张钉住从指针位置起错开排列（窗口客户区物理像素）", () => {
  const rects = staggeredPins({ x: 100, y: 50 }, 3, 2);
  expect(rects.map((r) => [r.x + r.width / 2, r.y + r.height / 2])).toEqual([
    [200, 100],
    [256, 156],
    [312, 212],
  ]);
  expect(PIN_LIMIT).toBe(20);
});

const pins = () => calls("pin_reference");

it("不超过 20 张时直接钉住，每张按来源钉", async () => {
  render(<Harness />);
  act(() => api.pin([card("1"), card("2", "L2")], { x: 10, y: 10 }));
  await waitFor(() => expect(pins()).toHaveLength(2));
  expect(pins().map((c) => [c.args.libraryId, c.args.imageId, c.args.crop])).toEqual([
    ["L1", "i1", null],
    ["L2", "i2", null],
  ]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("超过 20 张不弹确认：直接钉前 20 张，再用轻提示说明", async () => {
  const many = Array.from({ length: 23 }, (_, i) => card(String(i)));
  render(
    <>
      <Harness />
    </>,
  );
  act(() => api.pin(many, { x: 0, y: 0 }));
  await waitFor(() => expect(pins()).toHaveLength(20));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(pins().map((c) => c.args.imageId)).toEqual(many.slice(0, 20).map((c) => c.imageId));
  expect(await screen.findByText("已钉住前 20 张")).toBeTruthy();
});

it("新参考组：先换成空桌面，再按右键处依次钉住这些图", async () => {
  render(<Harness />);
  act(() => api.newGroup([card("1"), card("2")], { x: 100, y: 50 }));
  await waitFor(() => expect(pins()).toHaveLength(2));
  expect(calls().map((c) => c.command)).toEqual(["new_reference_desk", "pin_reference", "pin_reference"]);
  expect(pins().map((c) => c.args.imageId)).toEqual(["i1", "i2"]);
});

it("新参考组没有建成时说明原因，不把图钉进原来那一组", async () => {
  backend.on("new_reference_desk", () => {
    throw { code: "message", message: "磁盘已满" };
  });
  const onError = vi.fn();
  render(<Harness onError={onError} />);
  act(() => api.newGroup([card("1")], { x: 0, y: 0 }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith("磁盘已满"));
  expect(pins()).toHaveLength(0);
});

it("复制图片按卡片显示的来源复制原图，成功后轻提示（#105）", async () => {
  const onNotice = vi.fn(),
    onError = vi.fn();
  render(<Harness onNotice={onNotice} onError={onError} />);
  act(() => api.copy(card("2", "L2")));
  await waitFor(() => expect(onNotice).toHaveBeenCalledWith("已复制图片"));
  expect(calls("copy_reference_image").map((c) => c.args)).toEqual([{ libraryId: "L2", imageId: "i2" }]);
  expect(onError).not.toHaveBeenCalled();
});

it("复制失败或原文件不在时给出原因，不静默失败", async () => {
  const missing = () => {
    throw { code: "message", message: "原文件不在了，可能被移走或删除：C:/lib/originals/a.png" };
  };
  backend.on("copy_reference_image", missing);
  backend.on("reveal_reference_image", missing);
  const onNotice = vi.fn(),
    onError = vi.fn();
  render(<Harness onNotice={onNotice} onError={onError} />);
  act(() => api.copy(card("1")));
  await waitFor(() =>
    expect(onError).toHaveBeenCalledWith("无法复制图片：原文件不在了，可能被移走或删除：C:/lib/originals/a.png"),
  );
  act(() => api.reveal(card("1")));
  await waitFor(() =>
    expect(onError).toHaveBeenLastCalledWith(
      "无法在资源管理器中显示：原文件不在了，可能被移走或删除：C:/lib/originals/a.png",
    ),
  );
  expect(onNotice).not.toHaveBeenCalled();
});

it("在资源管理器中显示按卡片显示的来源定位原文件", async () => {
  const onError = vi.fn();
  render(<Harness onError={onError} />);
  act(() => api.reveal(card("1")));
  await waitFor(() => expect(calls("reveal_reference_image")).not.toEqual([]));
  expect(calls("reveal_reference_image")[0]!.args).toEqual({ libraryId: "L1", imageId: "i1" });
  expect(onError).not.toHaveBeenCalled();
});

it("从剪贴板导入交给导入入口，剪贴板是否有图片读后端", async () => {
  backend.on("clipboard_has_image", false);
  const importClipboard = vi.fn(async () => {});
  render(<Harness importClipboard={importClipboard} />);
  await expect(api.clipboardHasImage()).resolves.toBe(false);
  act(() => api.importClipboard());
  expect(importClipboard).toHaveBeenCalled();
});

it("从剪贴板导入失败（剪贴板没有图片）时给出原因", async () => {
  const onError = vi.fn();
  render(
    <Harness
      onError={onError}
      importClipboard={() => Promise.reject({ code: "message", message: "剪贴板里没有图片" })}
    />,
  );
  act(() => api.importClipboard());
  await waitFor(() => expect(onError).toHaveBeenCalledWith("剪贴板里没有图片"));
});

it("加入参考组按每张图的来源加入", async () => {
  render(<Harness />);
  act(() => api.addToGroup([card("1")], "g1"));
  await waitFor(() => expect(calls("workspace_source_group")).not.toEqual([]));
  const call = calls("workspace_source_group")[0]!;
  expect(call.args).toMatchObject({ target: { libraryId: "L1", imageId: "i1", contentId: "1" }, groupId: "g1" });
});

it("加入参考组带着右键处：加进的是桌面上那组时图钉在那里，与“钉住”一样依次错开", async () => {
  render(<Harness />);
  act(() => api.addToGroup([card("1"), card("2")], "g1", { x: 50, y: 60 }));
  await waitFor(() => expect(calls("workspace_source_group")).toHaveLength(2));
  const shown = calls("workspace_source_group").map((c) => (c.args as { shown: unknown }).shown);
  expect(shown).toEqual(staggeredPins({ x: 50, y: 60 }, 2, window.devicePixelRatio));
});

it.each([false, true])("retires the context-menu preview when the safety view changes (batch=%s)", async (batch) => {
  const preview = { imageIds: ["i1"], groups: [], token: "preview" };
  backend.on("preview_permanent_delete", preview);
  backend.on("preview_permanent_delete_batch", [{ libraryId: "L1", preview, error: null }]);
  const view = render(<Harness safe={false} />);
  act(() => api.purge(batch ? [card("1"), card("2")] : [card("1")]));
  const confirm = await screen.findByRole("button", { name: "永久删除 1 张" });
  await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
  expect(screen.getByRole("alertdialog").querySelector("img")?.src).toContain("L1/i1/");
  view.rerender(<Harness safe />);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(calls("permanent_delete")).toHaveLength(0);
  expect(calls("permanent_delete_batch")).toHaveLength(0);
});

it("only draws the visibility-checked preview, never the original cards or their titles", async () => {
  const imageIds = Array.from({ length: 12 }, (_, i) => `visible-${i}`);
  backend.on("preview_permanent_delete_batch", [
    { libraryId: "L1", preview: { imageIds, groups: [], token: "checked" }, error: null },
    { libraryId: "L2", preview: null, error: { code: "unknownImage" } },
  ]);
  render(<Harness safe />);
  const sealed = { ...card("sealed", "L2"), adult: true, originalName: "private-title" };
  act(() => api.purge([...imageIds.map((id) => card(id)), sealed]));
  await screen.findByRole("button", { name: "永久删除 12 张" });
  const dialog = screen.getByRole("alertdialog");
  expect(dialog.innerHTML).not.toMatch(/sealed|private-title/);
  expect(dialog.querySelectorAll("img")).toHaveLength(5);
  expect(dialog.querySelector("[data-more]")?.getAttribute("data-more")).toBe("+7");
  expect(dialog.querySelector("img")?.src).toContain("L1/visible-0/");
});

it("一张图的彻底删除按它显示的来源预览并确认", async () => {
  backend.on("preview_permanent_delete", { imageIds: ["i1"], groups: [], token: "t" });
  render(<Harness />);
  act(() => api.purge([card("1")]));
  fireEvent.click(await screen.findByRole("button", { name: "永久删除 1 张" }));
  await waitFor(() => expect(calls("permanent_delete")).not.toEqual([]));
  expect(calls("permanent_delete")[0]!.args).toMatchObject({ libraryId: "L1", ids: ["i1"], token: "t" });
});

it("跨图库的多张彻底删除：按图库分组预览，列出受影响的参考组，确认后逐组删除（#112）", async () => {
  backend.on("preview_permanent_delete_batch", [
    {
      libraryId: "L1",
      preview: { imageIds: ["i1"], groups: [{ groupId: "g", name: "姿势", imageIds: ["i1"] }], token: "t1" },
      error: null,
    },
    { libraryId: "L2", preview: { imageIds: ["i2", "i3"], groups: [], token: "t2" }, error: null },
  ]);
  backend.on("permanent_delete_batch", []);
  const onClearSelection = vi.fn(),
    onChanged = vi.fn(),
    onError = vi.fn();
  render(<Harness onClearSelection={onClearSelection} onChanged={onChanged} onError={onError} />);
  act(() => api.purge([named("1", "L1", "工作参考"), named("2", "L2", "私人收藏"), named("3", "L2", "私人收藏")]));
  expect(await screen.findByText("永久删除这 3 张图？原图与整理结果都会删除，无法恢复。")).toBeTruthy();
  expect(screen.getByText("姿势")).toBeTruthy();
  expect(screen.getByText("缺 1 张")).toBeTruthy();
  expect(calls("preview_permanent_delete_batch")[0]!.args).toEqual({
    targets: [
      { libraryId: "L1", imageId: "i1" },
      { libraryId: "L2", imageId: "i2" },
      { libraryId: "L2", imageId: "i3" },
    ],
  });
  fireEvent.click(screen.getByRole("button", { name: "永久删除 3 张" }));
  await waitFor(() => expect(onClearSelection).toHaveBeenCalled());
  expect(calls("permanent_delete_batch")[0]!.args).toEqual({
    groups: [
      { libraryId: "L1", imageIds: ["i1"], token: "t1" },
      { libraryId: "L2", imageIds: ["i2", "i3"], token: "t2" },
    ],
  });
  expect(onChanged).toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("某个图库断连时其他图库照常删除，并按图库报告没完成的原因（#112）", async () => {
  backend.on("preview_permanent_delete_batch", [
    { libraryId: "L1", preview: { imageIds: ["i1"], groups: [], token: "t1" }, error: null },
    { libraryId: "L2", preview: null, error: { code: "message", message: "图库暂时无法连接：E:\\私人收藏" } },
    { libraryId: "L3", preview: { imageIds: ["i3"], groups: [], token: "t3" }, error: null },
  ]);
  backend.on("permanent_delete_batch", [{ libraryId: "L3", error: { code: "message", message: "导入收尾失败" } }]);
  const onError = vi.fn(),
    onChanged = vi.fn();
  render(<Harness onError={onError} onChanged={onChanged} />);
  act(() => api.purge([named("1", "L1", "工作参考"), named("2", "L2", "私人收藏"), named("3", "L3", "移动盘")]));
  expect(await screen.findByText("永久删除这 2 张图？原图与整理结果都会删除，无法恢复。")).toBeTruthy();
  expect(screen.getByText("「私人收藏」的 1 张这次无法删除：图库暂时无法连接：E:\\私人收藏")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "永久删除 2 张" }));
  await waitFor(() => expect(onError).toHaveBeenCalled());
  expect(calls("permanent_delete_batch")[0]!.args).toEqual({
    groups: [
      { libraryId: "L1", imageIds: ["i1"], token: "t1" },
      { libraryId: "L3", imageIds: ["i3"], token: "t3" },
    ],
  });
  expect(onError).toHaveBeenCalledWith(
    "有图库没有删完。「私人收藏」：图库暂时无法连接：E:\\私人收藏；「移动盘」：导入收尾失败",
  );
  expect(onChanged).toHaveBeenCalled();
});

it("是否直接在文件夹里按卡片显示的来源读详情的文件夹（不算子文件夹）", async () => {
  backend.on("image", { folders: [{ id: "f9", name: "手部" }] });
  render(<Harness />);
  await expect(api.inFolder(card("1", "L2"), "f9")).resolves.toBe(true);
  await expect(api.inFolder(card("1", "L2"), "f1")).resolves.toBe(false);
  expect(calls("image")[0]!.args).toEqual({ libraryId: "L2", imageId: "i1" });
});

it("部分图库已删除、其他图库预览过期时取消重新列出：已删的图照样刷新并取消选择", async () => {
  const stale = { code: "deletePreviewStale" };
  let previews = 0;
  backend.on("preview_permanent_delete_batch", () => {
    previews += 1;
    return previews === 1
      ? [
          { libraryId: "L1", preview: { imageIds: ["i1"], groups: [], token: "t1" }, error: null },
          { libraryId: "L2", preview: { imageIds: ["i2"], groups: [], token: "t2" }, error: null },
        ]
      : [{ libraryId: "L2", preview: { imageIds: ["i2"], groups: [], token: "t2b" }, error: null }];
  });
  backend.on("permanent_delete_batch", [{ libraryId: "L2", error: stale }]);
  const onClearSelection = vi.fn(),
    onChanged = vi.fn();
  render(<Harness onClearSelection={onClearSelection} onChanged={onChanged} />);
  act(() => api.purge([named("1", "L1", "工作参考"), named("2", "L2", "私人收藏")]));
  fireEvent.click(await screen.findByRole("button", { name: "永久删除 2 张" }));
  expect(await screen.findByText("回收站或参考组刚有变化，已按最新情况重新列出。")).toBeTruthy();
  await screen.findByText("永久删除这 1 张图？原图与整理结果都会删除，无法恢复。");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(onClearSelection).toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("跨图库加入参考组：一个图库失败时其他图库照常完成，按图库报告（#112）", async () => {
  backend.on("workspace_source_group", (args) => {
    const target = (args as { target?: { libraryId: string } }).target;
    if (target?.libraryId === "L2") return Promise.reject({ code: "message", message: "资料库暂时不可用" });
    return null;
  });
  const onError = vi.fn();
  render(<Harness onError={onError} />);
  act(() =>
    api.addToGroup([named("1", "L1", "工作参考"), named("2", "L2", "私人收藏"), named("3", "L3", "移动盘")], "g1"),
  );
  await waitFor(() => expect(onError).toHaveBeenCalled());
  expect(calls("workspace_source_group").map((c) => (c.args.target as { libraryId: string }).libraryId)).toEqual([
    "L1",
    "L2",
    "L3",
  ]);
  expect(onError).toHaveBeenCalledWith("有图库没有加入参考组。「私人收藏」：资料库暂时不可用");
});
