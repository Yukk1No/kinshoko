import { expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import { describeCommandError } from "../ipc/commandError";
import { fakeBackend } from "../test/backend";
import { LibraryPicker } from "./LibraryPicker";
import { LibraryMaintenance, useBlockedLibraries } from "./LibraryMaintenance";

const activeWizard = () => screen.queryByRole("dialog", { name: /^(移动图库|升级图库|管理图库)$/ });

function mount() {
  const changed = vi.fn();
  render(
    <LibraryMaintenance ready onChanged={changed}>
      <LibraryPicker onChanged={changed} onCreate={vi.fn()} />
    </LibraryMaintenance>,
  );
  return changed;
}

const old = { id: "old", name: "习作参考", root: "D:\\work\\old" };
const second = { id: "second", name: "灵感收藏", root: "D:\\work\\second" };
const ready = { id: "ready", name: "工作图库", root: "C:\\work\\ready" };
const disk = { id: "offline", name: "移动硬盘", root: "E:\\offline" };
function outdated(library = old): LibraryRegistration {
  return {
    library,
    unavailable: { code: "libraryUnavailable", root: library.root, reason: { code: "outdatedLibrary" } },
  };
}
const missing: LibraryRegistration = {
  library: disk,
  unavailable: { code: "libraryUnavailable", root: disk.root, reason: { code: "notALibrary", path: disk.root } },
};
const online: LibraryRegistration = { library: ready, unavailable: null };

it("全离线时引导接回硬盘并刷新，在线、未登记和版本问题沿用各自空态", () => {
  const recheck = vi.fn();
  function Wall({ entries }: { entries: LibraryRegistration[] }) {
    return useBlockedLibraries({ kind: "all" }, entries, recheck) ?? <button type="button">导入图片</button>;
  }
  const wall = (...entries: LibraryRegistration[]) => (
    <LibraryMaintenance ready={false} onChanged={vi.fn()}>
      <Wall entries={entries} />
    </LibraryMaintenance>
  );
  const { rerender } = render(wall(missing));
  expect(screen.getByRole("heading", { name: "图库未连接" })).toBeTruthy();
  expect(screen.getByText(/接上硬盘/)).toBeTruthy();
  expect(screen.queryByText("导入图片")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "刷新" }));
  expect(recheck).toHaveBeenCalledTimes(1);
  rerender(wall(missing, online));
  expect(screen.getByText("导入图片")).toBeTruthy();
  rerender(wall());
  expect(screen.getByText("导入图片")).toBeTruthy();
  rerender(wall(missing, outdated()));
  expect(screen.getByText("1 个图库需要升级")).toBeTruthy();
  rerender(wall(missing, { library: old, unavailable: { code: "newerLibrary" } }));
  expect(screen.getByText("请更新软件")).toBeTruthy();
});

it("旧图库的原因不用路径和移动盘建议包起来，真正缺失的图库仍然有位置提示", () => {
  expect(describeCommandError(outdated().unavailable!)).toBe("升级图库后即可查看图片");
  expect(describeCommandError(missing.unavailable!)).toContain(disk.root);
});

async function manage() {
  fireEvent.click(screen.getByRole("button", { name: "打开、新建或管理图库" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "管理图库" }));
  return within(await screen.findByRole("dialog", { name: "管理图库" }));
}

it("管理图库里只让旧库升级、未连接的库重连、正常库移动", async () => {
  fakeBackend.typed({ registered_libraries: [outdated(), missing, online] });
  mount();
  await screen.findByText("1 个图库需要升级");
  const dialog = await manage();
  await waitFor(() => expect(screen.queryByText("1 个图库需要升级")).toBeNull());
  expect(await dialog.findByRole("button", { name: "升级 习作参考" })).toBeTruthy();
  expect(dialog.getAllByRole("button", { name: "重新连接" })).toHaveLength(1);
  expect(dialog.getByRole("button", { name: "移动 工作图库" })).toBeTruthy();
});

it("升级提示不挡操作，稍后或 Esc 退出后仍能从管理图库找到入口", async () => {
  const api = fakeBackend.typed({ registered_libraries: [outdated(), outdated(second), online, missing] });
  mount();
  expect(await screen.findByText("2 个图库需要升级")).toBeTruthy();
  expect(activeWizard()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "查看" }));
  const review = within(await screen.findByRole("dialog", { name: "升级图库" }));
  expect(review.getAllByRole("checkbox", { checked: true })).toHaveLength(2);
  expect(review.queryByText(ready.name)).toBeNull();
  expect(review.queryByText(disk.name)).toBeNull();
  fireEvent.click(review.getByRole("button", { name: "稍后" }));
  await waitFor(() => expect(activeWizard()).toBeNull());
  const list = await manage();
  fireEvent.click(await list.findByRole("button", { name: "升级 习作参考" }));
  const single = await screen.findByRole("dialog", { name: "升级图库" });
  expect(within(single).queryByText(second.name)).toBeNull();
  expect(screen.getByRole("dialog", { description: "升级前会在原处备份图库信息" })).toBe(single);
  const risk = within(single).getByText("升级后旧版软件可能无法打开图库").closest(".k-risk-note");
  expect(risk?.querySelector(".k-warn-icon")).toBeTruthy();
  expect(single.querySelectorAll(".k-risk-note")).toHaveLength(1);
  // 对象块在前，提醒紧跟着它。
  expect(risk?.previousElementSibling?.textContent).toBe(old.name + old.root);
  expect(risk?.previousElementSibling?.className).toContain("k-object-summary is-compact");
  fireEvent.keyDown(single, { key: "Escape" });
  await waitFor(() => expect(activeWizard()).toBeNull());
  expect(api.calls("upgrade_library")).toHaveLength(0);
  expect(screen.queryByText("2 个图库需要升级")).toBeNull();
});

it("失败的库可以单独重试，不重复升级成功的库", async () => {
  let fail = true;
  const calls: string[] = [];
  const api = fakeBackend.typed({
    registered_libraries: [outdated(), outdated(second), online],
    upgrade_library: ({ library }) => {
      calls.push(library.id);
      if (fail && library.id === second.id) throw { code: "migration", detail: "CREATE TABLE private_data" };
      return "before.sqlite";
    },
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "查看" }));
  const review = within(await screen.findByRole("dialog", { name: "升级图库" }));
  fireEvent.click(review.getByRole("button", { name: "升级图库" }));
  const retry = await review.findByRole("button", { name: "重试" });
  expect(review.getByRole("alert").textContent).not.toContain("CREATE TABLE");
  expect(calls).toEqual([old.id, second.id]);
  fail = false;
  api.on("registered_libraries", [online]);
  fireEvent.click(retry);
  await waitFor(() => expect(activeWizard()).toBeNull());
  expect(calls).toEqual([old.id, second.id, second.id]);
});

it("从打开图库选到旧库时，确认后才升级并登记所选身份", async () => {
  const api = fakeBackend.typed({
    registered_libraries: [online],
    pick_folder: old.root,
    register_library: () => {
      throw outdated().unavailable;
    },
    inspect_library: old,
    upgrade_library: "before.sqlite",
  });
  const changed = mount();
  fireEvent.click(screen.getByRole("button", { name: "打开、新建或管理图库" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "打开图库…" }));
  const review = within(await screen.findByRole("dialog", { name: "升级图库" }));
  expect(review.getByText(old.name)).toBeTruthy();
  expect(api.calls("upgrade_library")).toHaveLength(0);
  fireEvent.click(review.getByRole("button", { name: "升级图库" }));
  await waitFor(() => expect(changed).toHaveBeenCalledWith(old));
  expect(api.calls("upgrade_library")[0].args).toMatchObject({ library: old, selected: true });
});

it("移动前可以改文件夹名，核对失败时保留输入，重试后才显示新位置", async () => {
  let fail = true;
  const parent = "C:\\Pictures";
  const moved = { ...ready, root: parent + "\\Reference" };
  const api = fakeBackend.typed({
    registered_libraries: [online],
    pick_folder: parent,
    move_library: () => {
      if (fail) throw { code: "libraryMoveVerification" };
      return moved;
    },
  });
  mount();
  const list = await manage();
  fireEvent.click(await list.findByRole("button", { name: "移动 工作图库" }));
  const review = within(await screen.findByRole("dialog", { name: "移动图库" }));
  expect(review.getByRole("group", { name: "原位置" }).querySelector(".k-path")?.textContent).toBe(ready.root);
  expect((review.getByRole("button", { name: "移动图库" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(review.getByRole("textbox", { name: "文件夹名" }), { target: { value: "Reference" } });
  fireEvent.click(review.getByRole("button", { name: "选择存放位置" }));
  expect(await review.findByText(moved.root)).toBeTruthy();
  expect(api.calls("move_library")).toHaveLength(0);
  fireEvent.click(review.getByRole("button", { name: "移动图库" }));
  expect((await review.findByRole("alert")).textContent).toContain("仍使用原位置");
  expect(review.getByDisplayValue("Reference")).toBeTruthy();
  fail = false;
  api.on("registered_libraries", [{ library: moved, unavailable: null }]);
  fireEvent.click(review.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(activeWizard()).toBeNull());
  expect(api.calls("move_library")).toHaveLength(2);
  expect(api.calls("move_library")[1].args).toMatchObject({ library: ready, parent, folder: "Reference" });
  expect(await screen.findByText(moved.root)).toBeTruthy();
});

it("复制时显示完整新位置，Esc 不打断复制，取消只发给这一次移动", async () => {
  const parent = "C:\\Pictures\\Ideas\\Drawings\\Landscapes and backgrounds";
  let stop!: () => void;
  const api = fakeBackend.typed({
    registered_libraries: [online],
    pick_folder: parent,
    move_library: ({ onProgress }) => {
      onProgress.onmessage({ doneBytes: 42, totalBytes: 100 });
      return new Promise((_, reject) => {
        stop = () => reject({ code: "libraryMoveCancelled" });
      });
    },
    cancel_library_move: () => {
      stop();
      return null;
    },
  });
  mount();
  const list = await manage();
  fireEvent.click(await list.findByRole("button", { name: "移动 工作图库" }));
  const dialog = await screen.findByRole("dialog", { name: "移动图库" });
  const review = within(dialog);
  fireEvent.click(review.getByRole("button", { name: "选择存放位置" }));
  const target = parent + "\\工作图库";
  expect(await review.findByText(target)).toBeTruthy();
  fireEvent.click(review.getByRole("button", { name: "移动图库" }));
  expect(await review.findByRole("progressbar")).toHaveProperty("value", 42);
  expect(review.getByText(target)).toBeTruthy();
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(activeWizard()).toBeTruthy();
  expect(api.calls("cancel_library_move")).toHaveLength(0);
  fireEvent.click(review.getByRole("button", { name: "取消" }));
  await waitFor(() => expect(activeWizard()).toBeNull());
  expect(api.calls("cancel_library_move")[0].args.token).toEqual(api.calls("move_library")[0].args.token);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("取消勾选的图库保持原样，重复出现的旧状态不再提示", async () => {
  const api = fakeBackend.typed({
    registered_libraries: [outdated(), outdated(second), online],
    upgrade_library: "before.sqlite",
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "查看" }));
  const review = within(await screen.findByRole("dialog", { name: "升级图库" }));
  fireEvent.click(review.getByRole("checkbox", { name: second.name }));
  fireEvent.click(review.getByRole("button", { name: "升级图库" }));
  await waitFor(() => expect(activeWizard()).toBeNull());
  expect(api.calls("upgrade_library").map((call) => call.args.library)).toEqual([old]);
  expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
});

it("已复制但切换失败时只让用户关闭，不会对已有副本重复移动", async () => {
  const parent = "C:\\Pictures";
  const api = fakeBackend.typed({
    registered_libraries: [online],
    pick_folder: parent,
    move_library: () => {
      throw { code: "libraryMoveNotSwitched" };
    },
  });
  mount();
  const list = await manage();
  fireEvent.click(await list.findByRole("button", { name: "移动 工作图库" }));
  const review = within(await screen.findByRole("dialog", { name: "移动图库" }));
  fireEvent.click(review.getByRole("button", { name: "选择存放位置" }));
  const target = parent + "\\工作图库";
  await review.findByText(target);
  fireEvent.click(review.getByRole("button", { name: "移动图库" }));
  expect((await review.findByRole("alert")).textContent).toContain("请保留原文件夹");
  expect(review.getByText(target)).toBeTruthy();
  expect(review.queryByRole("button", { name: "重试" })).toBeNull();
  fireEvent.click(review.getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(activeWizard()).toBeNull());
  expect(api.calls("move_library")).toHaveLength(1);
});
