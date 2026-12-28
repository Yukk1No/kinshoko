import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TagLabel } from "../bindings/TagLabel";
import { fakeBackend } from "../test/backend";
import { conditionName, SmartFolderOutcome } from "./SmartFolderOutcome";

const author: TagLabel = { id: "art", namespace: "artist", name: "千夏", untranslated: false, hasExternal: false };
const character: TagLabel = { ...author, id: "char", namespace: "character" };
const work: TagLabel = { ...author, id: "book", namespace: "work", name: "海边车站与夏日黄昏的最后一班电车" };
const tags = [character, author];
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

it("同名同数的常用标签按类别区分，选中后交回对应身份", async () => {
  fakeBackend.typed({
    tagging_status: { state: "starting" },
    smart_folder_common_tags: [
      ...tags.map((tag) => ({ tag, count: 8, cards: [] })),
      { tag: work, count: 7, cards: [] },
    ],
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
  fireEvent.click(screen.getByRole("button", { name: `${work.name} 7 张` }));
  expect(onTag.mock.calls).toEqual([["art"], ["char"], ["book"]]);
});

it("没有结果时能分清去掉哪个同名条件，自动起名仍用标签显示名", async () => {
  fakeBackend.typed({
    tagging_status: { state: "starting" },
    workspace_browse: ({ query }) => ({
      cards: [],
      total: query.conditions.conditions.length === 2 ? 0 : 4,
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
  fireEvent.click(await screen.findByRole("button", { name: "去掉“作者：千夏”，有 4 张" }));
  fireEvent.click(screen.getByRole("button", { name: "去掉“角色：千夏”，有 4 张" }));
  expect(onRemove.mock.calls).toEqual([[1], [0]]);
  expect(conditionName(conditions[0]!, tree[0])).toBe("千夏");
});
