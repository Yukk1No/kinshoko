// 给尚未翻译的标签起名（#182）：详情面板里“文/A”图标是按钮，就地弹框保存当前界面语言的名称偏好。
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { tipText } from "../test/tip";
import type { CatalogTag } from "../bindings/CatalogTag";
import type { ImageTags } from "../bindings/ImageTags";
import type { TagLabel } from "../bindings/TagLabel";
import { OpenTagNameSettings } from "../tags/TagNameSettings";
import { TagPanel } from "./TagPanel";

const label = (id: string, name: string, untranslated = false): TagLabel => ({
  id,
  namespace: "general",
  name,
  untranslated,
  hasExternal: true,
});
const image = (ahoge: TagLabel): ImageTags => ({
  imageId: "a",
  tags: [{ tag: ahoge, origins: [{ kind: "source", source: "model:pixai", score: 0.64 }] }],
  rejected: [],
});
const catalogTag = (id: string, zh: string | null, external: string): CatalogTag => ({
  id,
  namespace: "general",
  names: zh ? [{ lang: "zh-CN", name: zh }] : [],
  defaultNames: zh ? [{ lang: "zh-CN", name: zh }] : [],
  namePreferences: [] as { lang: string; name: string }[],
  aliases: [],
  external: [{ vocabulary: "danbooru", name: external }],
});

/** 后端：一张图一个尚未翻译的标签；保存名称偏好后它按新名字显示。 */
function backend(multiple = false) {
  const state = { name: null as string | null, edits: [] as unknown[] };
  fakeBackend.typed({
    catalog_image_tags: () => {
      const tag = state.name ? label("t-ahoge", state.name) : label("t-ahoge", "ahoge", true);
      const identities = [{ localTagId: "t-ahoge", catalogId: "c-ahoge", tag }];
      if (multiple) identities.push({ localTagId: "t-ahoge", catalogId: "c-other", tag: label("c-other", "阿呆毛") });
      return { image: image(tag), identities };
    },
    inspect_tag_catalog: {
      libraries: [],
      catalog: {
        revision: 1,
        mappings: [],
        tags: [catalogTag("c-ahoge", null, "ahoge"), catalogTag("c-other", "阿呆毛", "other_hair")],
      },
    },
    edit_tag_name: (args) => {
      state.edits.push(args);
      state.name = (args as { edit: { name: { name: string } } }).edit.name.name;
      return { libraries: [], catalog: { revision: 2, mappings: [], tags: [] } };
    },
  });
  return state;
}

const chips = () => screen.getByRole("list", { name: "有效标签" });

it("点“文/A”打开重命名框，保存当前界面语言的名称偏好，之后标签按新名字显示、不再有“文/A”", async () => {
  const state = backend();
  render(<TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />);
  const button = await screen.findByRole("button", { name: "重命名“ahoge”" });
  expect(await tipText(button)).toBe("尚未翻译");
  fireEvent.click(button);
  const dialog = await screen.findByRole("dialog", { name: "重命名“ahoge”" });
  expect(dialog.textContent).toContain("更新内置译名时会保留这个名字，可以在设置里恢复默认");
  expect(dialog.textContent).not.toContain("简体中文");
  const input = within(dialog).getByRole("textbox", { name: "显示名" });
  expect(input.getAttribute("placeholder")).toBeNull();
  const save = within(dialog).getByRole("button", { name: "保存显示名" });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input, { target: { value: "  呆毛 " } });
  fireEvent.click(save);
  await waitFor(() => expect(within(chips()).getByText("呆毛")).toBeTruthy());
  expect(state.edits).toEqual([
    { catalogId: "c-ahoge", edit: { kind: "prefer", name: { lang: "zh-CN", name: "呆毛" } } },
  ]);
  expect(screen.queryByRole("button", { name: /重命名/ })).toBeNull();
  expect(screen.queryByRole("dialog", { name: "重命名“ahoge”" })).toBeNull();
});

it("和另一个标签的显示名相同时提示两者仍是不同的标签，但仍可保存", async () => {
  const state = backend();
  render(<TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "重命名“ahoge”" }));
  const dialog = await screen.findByRole("dialog", { name: "重命名“ahoge”" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "显示名" }), { target: { value: "阿呆毛" } });
  await within(dialog).findByText("标签“阿呆毛”已用这个名字，两者仍是不同的标签");
  fireEvent.click(within(dialog).getByRole("button", { name: "保存显示名" }));
  await waitFor(() => expect(state.edits).toHaveLength(1));
  expect((state.edits[0] as { catalogId: string }).catalogId).toBe("c-ahoge");
});

it("取消不保存", async () => {
  const state = backend();
  render(<TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "重命名“ahoge”" }));
  const dialog = await screen.findByRole("dialog", { name: "重命名“ahoge”" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "显示名" }), { target: { value: "呆毛" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "重命名“ahoge”" })).toBeNull());
  expect(state.edits).toEqual([]);
});

it("同一标签列出全部归一说明，改名仍定位到第一条身份", async () => {
  backend(true);
  const open = vi.fn();
  render(
    <OpenTagNameSettings value={open}>
      <TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />
    </OpenTagNameSettings>,
  );
  fireEvent.focus((await screen.findByText("ahoge")).closest("li")!);
  const tip = await screen.findByRole("dialog", { name: "“ahoge”的出处" });
  expect(tip.textContent).toContain("对应到：ahoge");
  expect(tip.textContent).toContain("对应到：阿呆毛");
  fireEvent.click(await screen.findByRole("button", { name: "重命名“ahoge”" }));
  const dialog = await screen.findByRole("dialog", { name: "重命名“ahoge”" });
  fireEvent.click(within(dialog).getByRole("button", { name: "在设置中管理“ahoge”的名称和别名" }));
  expect(open).toHaveBeenCalledWith("c-ahoge");
});

it("之后词表更新、标签重新读取时，仍显示画师起的名字", async () => {
  const state = backend();
  const { rerender } = render(<TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "重命名“ahoge”" }));
  const dialog = await screen.findByRole("dialog", { name: "重命名“ahoge”" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "显示名" }), { target: { value: "呆毛" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "保存显示名" }));
  await waitFor(() => expect(within(chips()).getByText("呆毛")).toBeTruthy());
  // 词表变化事件让代次递增：重新读取后名字不变，“文/A”也不回来。
  rerender(<TagPanel libraryId="L1" ids={["a"]} safe={false} generation={1} onError={() => {}} />);
  await waitFor(() => expect(within(chips()).getByText("呆毛")).toBeTruthy());
  expect(screen.queryByRole("button", { name: /重命名/ })).toBeNull();
  expect(state.edits).toHaveLength(1);
});
