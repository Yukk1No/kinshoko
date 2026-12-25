import { expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { TagGroupsDialog } from "../workspace/TagGroupsDialog";
import { SharedTagGroupsSettings } from "./SharedTagGroupsSettings";
import { TagGroupsPane } from "./TagGroupsPane";
import { ToastProvider } from "../ui/Toast";

const tag = (id: string, name: string) => ({
  id,
  namespace: "general" as const,
  name,
  untranslated: false,
  hasExternal: true,
});

it("给分组加标签时，读取失败不显示没有匹配，也不改成员", async () => {
  const fake = fakeBackend.typed({
    shared_tag_groups: [{ id: "G", name: "猫", namespace: null, tags: [], sources: [] }],
    workspace_candidates: () => Promise.reject({ code: "libraryMoveBusy" }),
    edit_shared_tag_group: null,
  });
  render(<TagGroupsPane safe generation={0} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "给“猫”添加标签" }));
  const input = screen.getByRole("combobox", { name: "挑一个标签" });
  fireEvent.change(input, { target: { value: "猫" } });
  expect((await screen.findByRole("alert")).textContent).toContain("无法读取标签");
  expect(screen.queryByText("没有匹配的标签")).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(fake.calls("edit_shared_tag_group")).toEqual([]);
});

it.each(["设置", "主窗"])("%s给分组加标签时用原名或可见图库区分同名候选，只添加选中那一项", async (entry) => {
  const candidate = (id: string, name: string) => ({ tag: tag(id, name), via: null, count: 3 });
  const fake = fakeBackend.typed({
    shared_tag_groups: [{ id: "G", name: "猫", namespace: null, tags: [], sources: [] }],
    workspace_candidates: ({ safeMode }) => [
      { ...candidate("tail-a", "猫尾"), sourceNames: ["猫尾"], libraryNames: safeMode ? ["收藏"] : ["收藏", "隐藏库"] },
      { ...candidate("tail-b", "猫尾"), sourceNames: ["猫尾"], libraryNames: ["速写"] },
      { ...candidate("ears-a", "猫耳"), sourceNames: ["ねこみみ"], libraryNames: ["收藏"] },
      { ...candidate("ears-b", "猫耳"), sourceNames: ["cat ears"], libraryNames: ["速写"] },
      candidate("paw-a", "猫爪"),
      candidate("paw-b", "猫爪"),
    ],
    edit_shared_tag_group: null,
  });
  render(
    <ToastProvider>
      {entry === "设置" ? (
        <SharedTagGroupsSettings onError={() => {}} />
      ) : (
        <TagGroupsDialog open onOpenChange={() => {}} safe generation={0} onBrowse={() => {}} onError={() => {}} />
      )}
    </ToastProvider>,
  );
  const add = await screen.findByRole("button", { name: "给“猫”添加标签" });
  fireEvent.click(add);
  const input = screen.getByRole("combobox", { name: "挑一个标签" });
  fireEvent.change(input, { target: { value: "猫" } });
  const list = await screen.findByRole("listbox", { name: "挑一个标签" });
  const options = within(list).getAllByRole("option");
  expect(options.map((row) => row.textContent)).toEqual([
    "猫尾图库 收藏3",
    "猫尾图库 速写3",
    "猫耳原名 ねこみみ3",
    "猫耳原名 cat ears3",
    "猫爪3",
    "猫爪3",
  ]);
  if (entry === "设置") {
    fireEvent.click(within(list).getByRole("option", { name: /cat ears/ }));
  } else {
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
  }
  await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("给“猫”添加标签"));
  expect(fake.calls("edit_shared_tag_group").map((call) => call.args)).toEqual([
    { edit: { kind: "addMembers", groupId: "G", tagIds: [entry === "设置" ? "ears-b" : "tail-b"] }, safeMode: true },
  ]);
});

// 给分组添加标签（设计系统 Combobox）：已在分组里的标签不列，但不能占掉候选的名额；Esc 只收起输入框。
it("添加标签时不列已有成员，仍列满其余匹配的标签；Esc 收起后焦点回到“添加标签”", async () => {
  const members = ["猫耳", "猫尾"].map((name, i) => tag(`has-${i}`, name));
  const others = Array.from({ length: 9 }, (_, i) => tag(`t-${i}`, `猫${i}`));
  const limits: number[] = [];
  fakeBackend.typed({
    shared_tag_groups: [
      { id: "G", name: "猫", namespace: null, tags: members.map((t) => ({ tag: t, count: 1 })), sources: [] },
    ],
    workspace_candidates: (args) => {
      const { limit } = args as { limit: number };
      limits.push(limit);
      return [...members, ...others].slice(0, limit).map((t, i) => ({ tag: t, via: null, count: 20 - i }));
    },
  });
  render(
    <ToastProvider>
      <TagGroupsPane safe={false} generation={0} onBrowse={() => {}} onError={() => {}} />
    </ToastProvider>,
  );
  const add = await screen.findByRole("button", { name: "给“猫”添加标签" });
  await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(add);
  const input = screen.getByRole("combobox", { name: "挑一个标签" });
  input.focus();
  fireEvent.change(input, { target: { value: "猫" } });

  const list = await screen.findByRole("listbox", { name: "挑一个标签" });
  await within(list).findByRole("option", { name: /猫7/ });
  const names = within(list)
    .getAllByRole("option")
    .map((o) => o.textContent);
  expect(names.filter((n) => /猫耳|猫尾/.test(n ?? ""))).toEqual([]);
  expect(names.filter((n) => /^猫\d/.test(n ?? ""))).toHaveLength(8);
  expect(limits.at(-1)).toBe(10);

  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  input.dispatchEvent(escape);
  expect(escape.defaultPrevented).toBe(true);
  await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("给“猫”添加标签"));
  expect(screen.queryByRole("combobox", { name: "挑一个标签" })).toBeNull();
});
