import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TagLabel } from "../bindings/TagLabel";
import { i18n } from "../i18n/instance";
import { fakeBackend } from "../test/backend";
import { SmartFolderOutcome } from "./SmartFolderOutcome";

const artist: TagLabel = { id: "art", namespace: "artist", name: "千夏", untranslated: false, hasExternal: false };
const character: TagLabel = { ...artist, id: "char", namespace: "character" };
const work: TagLabel = { ...artist, id: "book", namespace: "work", name: "海边车站与夏日黄昏的最后一班电车" };
const props = {
  libraryId: "L1",
  scope: { kind: "library", libraryId: "L1", scope: { kind: "all" } },
  generation: 1,
  range: { kind: "library", name: "" },
  whole: null,
  saved: null,
  safe: true,
  open: true,
  onError: vi.fn(),
} as const;
const ready = { loading: false, refreshing: false, error: null };

it("常用标签只给跨类别的同名项加类别，选择时保留各自的身份", async () => {
  const other: TagLabel = { ...artist, id: "other", name: "薄雾" };
  fakeBackend.typed({
    tagging_status: { state: "starting" },
    smart_folder_common_tags: [character, artist, work, other, { ...other, id: "twin" }].map((tag) => ({
      tag,
      count: 8,
      cards: [],
    })),
  });
  const onTag = vi.fn();
  render(
    <SmartFolderOutcome
      {...props}
      input={{ conditions: [], exact: false }}
      tree={{ ...ready, value: null }}
      onTag={onTag}
      onRemove={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "作者：千夏 8 张" }));
  fireEvent.click(screen.getByRole("button", { name: "角色：千夏 8 张" }));
  fireEvent.click(screen.getByRole("button", { name: `${work.name} 8 张` }));
  const twins = screen.getAllByRole("button", { name: "薄雾 8 张" });
  expect(twins).toHaveLength(2);
  for (const button of twins) fireEvent.click(button);
  expect(onTag.mock.calls).toEqual([["art"], ["char"], ["book"], ["other"], ["twin"]]);
});

function showRemovals(tags: TagLabel[]) {
  fakeBackend.typed({
    tagging_status: { state: "starting" },
    workspace_browse: ({ query }) => ({
      cards: [],
      total: query.conditions.conditions.length === tags.length ? 0 : 4,
      nextCursor: null,
      status: { revision: "r1", libraries: [] },
    }),
  });
  const conditions = tags.map(({ id }) => ({ negate: false, any: [{ kind: "tag" as const, id, dismissed: [] }] }));
  const tree = tags.map((tag) => ({ negate: false, any: [{ kind: "tag" as const, tag, similar: [] }] }));
  const onRemove = vi.fn();
  render(
    <SmartFolderOutcome
      {...props}
      input={{ conditions, exact: false }}
      tree={{ ...ready, value: { conditions: tree } }}
      onTag={vi.fn()}
      onRemove={onRemove}
    />,
  );
  return onRemove;
}

it("零结果时能分清同名条件，单击去掉作者只移除原来第二项", async () => {
  const remove = showRemovals([character, artist, work]);
  const button = await screen.findByRole("button", { name: "去掉“作者：千夏”，有 4 张" });
  expect(screen.getByRole("button", { name: "去掉“角色：千夏”，有 4 张" })).toBeTruthy();
  expect(screen.getByRole("button", { name: `去掉“${work.name}”，有 4 张` })).toBeTruthy();
  fireEvent.click(button);
  expect(remove).toHaveBeenCalledExactlyOnceWith(1);
});

it("同类同名的两个条件不编序号，也不合并去掉条件的操作", async () => {
  const remove = showRemovals([artist, { ...artist, id: "twin" }]);
  const buttons = await screen.findAllByRole("button", { name: "去掉“千夏”，有 4 张" });
  expect(buttons).toHaveLength(2);
  fireEvent.click(buttons[1]!);
  expect(remove).toHaveBeenCalledExactlyOnceWith(1);
});

it("英文也能按类别选择去掉哪个同名条件", async () => {
  await act(() => i18n.changeLanguage("en"));
  try {
    const remove = showRemovals([character, artist]);
    const button = await screen.findByRole("button", { name: "4 images without “Character: 千夏”" });
    expect(screen.getByRole("button", { name: "4 images without “Artist: 千夏”" })).toBeTruthy();
    fireEvent.click(button);
    expect(remove).toHaveBeenCalledExactlyOnceWith(0);
  } finally {
    await act(() => i18n.changeLanguage("zh-CN"));
  }
});

const longName = "千夏在海边车站等候最后一班电车时遇见夏日黄昏逆光下的白色飞鸟和远方的灯塔";

it.each([
  ["zh-CN", longName, "作者：", "去掉“", "”，有 4 张"],
  ["en", longName.repeat(8).slice(0, 256), "Artist: ", "4 images without “", "”"],
] as const)(
  "长同名条件只缩名称，张数独立显示，点击作者仍只移除第二项（%s）",
  async (lang, name, prefix, before, after) => {
    await act(() => i18n.changeLanguage(lang));
    try {
      const remove = showRemovals([
        { ...character, name },
        { ...artist, name },
      ]);
      const label = prefix + name;
      const button = await screen.findByRole("button", { name: before + label + after });
      const title = screen.getByText(label);
      expect(button.contains(title)).toBe(true);
      expect(button.textContent).toBe(before + label + after);
      fireEvent.click(title);
      expect(remove).toHaveBeenCalledExactlyOnceWith(1);
    } finally {
      await act(() => i18n.changeLanguage("zh-CN"));
    }
  },
);
