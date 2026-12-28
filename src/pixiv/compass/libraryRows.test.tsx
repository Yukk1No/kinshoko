import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "../../i18n";
import { pickerRows } from "../../test/picker";
import * as popovers from "../../ui/PickerPopover";
import { CompassTop } from "./CompassTop";
import { dockProps, libraries, library, setUpDock } from "./compass.fixtures";
import { LibraryPicker } from "./libraries";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => {
    await i18n.changeLanguage("zh-CN");
  });
});

it("顶部只读当前库，换库菜单打开后跟着名单、当前库和语言更新", async () => {
  const picker = vi.spyOn(popovers, "PickerPopover");
  const { ranking, bookmarks, artists } = dockProps();
  const top = (libraryId: string) => (
    <CompassTop
      place="ranking"
      fit="wide"
      ranking={{ ...ranking, auto: { subscriptionId: "sub", libraryId } }}
      bookmarks={bookmarks}
      artists={artists}
    />
  );
  const { rerender } = render(top("lib-a"));
  fireEvent.click(screen.getByRole("button", { name: "自动收日榜，收进「参考」" }));
  const change = await screen.findByRole("menuitem", { name: "改收进的库" });
  expect(picker.mock.calls.filter(([props]) => props.items.length)).toHaveLength(0);
  fireEvent.click(change);
  await screen.findByRole("option", { name: "参考" });
  expect(pickerRows()[0].selected).toBe(true);
  libraries.list = [
    library("a", "Art", "D:/work/one/refs/art"),
    library("b", "ART", "D:/work/two/refs/art"),
    library("c", "Archive", "E:/archive", true),
  ];
  rerender(top("b"));
  expect(pickerRows()[1]).toMatchObject({ name: "ART", selected: true });
  expect(screen.getByTitle("D:/work/one/refs/art").textContent).toContain("…/one/refs/art");
  expect(screen.getByTitle("D:/work/two/refs/art").textContent).toContain("…/two/refs/art");
  await act(async () => {
    await i18n.changeLanguage("en");
  });
  expect(screen.getByTitle("E:/archive").textContent).toContain("Not connected");
  fireEvent.click(screen.getByRole("option", { name: "New library…" }));
  expect(ranking.onCreateLibrary).toHaveBeenCalledWith("sub");
});

it("加载中不误报移除，当前离线库只列一次，收起后沿用退场前的选项", async () => {
  const picker = vi.spyOn(popovers, "PickerPopover");
  const view = (open: boolean, current: string) => (
    <LibraryPicker
      open={open}
      anchor={document.body}
      current={current}
      onPick={vi.fn()}
      onCreate={vi.fn()}
      onClose={vi.fn()}
    />
  );
  libraries.ready = false;
  const { rerender } = render(view(true, "gone"));
  await screen.findByRole("option", { name: "正在读取图库…" });
  expect(pickerRows().map((r) => r.name)).toEqual(["正在读取图库…", "新建图库…"]);
  libraries.ready = true;
  libraries.list = [...libraries.list, library("c", "Archive", "E:/archive", true)];
  rerender(view(true, "gone"));
  expect(pickerRows()[0]).toMatchObject({ name: "图库已移除", selected: true, disabled: true });
  rerender(view(true, "c"));
  expect(pickerRows().map((r) => r.name)).toEqual(["Archive", "参考", "照片", "新建图库…"]);
  expect(pickerRows()[0]).toMatchObject({ selected: true, disabled: true });
  const items = picker.mock.lastCall![0].items;
  rerender(view(false, "lib-b"));
  expect(picker.mock.lastCall![0].open).toBe(false);
  libraries.list = [];
  rerender(view(false, "gone"));
  expect(picker.mock.lastCall![0].items).toBe(items);
  rerender(view(true, "gone"));
  expect(pickerRows().map((r) => r.name)).toEqual(["图库已移除", "新建图库…"]);
});
