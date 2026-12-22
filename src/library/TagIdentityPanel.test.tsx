import { expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { CatalogTag } from "../bindings/CatalogTag";
import type { LibraryTagMapping } from "../bindings/LibraryTagMapping";
import type { TagCatalogWorkspace } from "../bindings/TagCatalogWorkspace";
import type { VocabularyTag } from "../bindings/VocabularyTag";
import { fakeBackend } from "../test/backend";
import { TagIdentityPanel } from "./TagIdentityPanel";
import { pickerNames, pickerRows, pickValue } from "../test/picker";

it("inspects ambiguous local tags and saves an explicit shared correspondence", async () => {
  const tag = (id: string, name: string): CatalogTag => ({
    id,
    namespace: "general",
    names: [{ lang: "zh-CN", name }],
    defaultNames: [],
    namePreferences: [],
    aliases: [],
    external: [],
  });
  const local = (id: string, name: string): VocabularyTag => ({
    id,
    namespace: "general",
    names: [{ lang: "zh-CN", name }],
    aliases: [],
    external: [],
    count: 1,
  });
  const mapping = (libraryId: string, localTagId: string, catalogId: string, name: string): LibraryTagMapping => ({
    libraryId,
    localTagId,
    catalogId,
    legacy: local(localTagId, name),
    basis: "independent",
    nameProvenance: "pending",
  });
  let workspace: TagCatalogWorkspace = {
    libraries: [
      { library: { id: "a", name: "第一库", root: "a" }, unavailable: null },
      { library: { id: "b", name: "第二库", root: "b" }, unavailable: null },
    ],
    catalog: {
      revision: 1,
      tags: [tag("blue", "蓝发"), tag("azure", "青丝")],
      mappings: [mapping("a", "local-a", "blue", "蓝发"), mapping("b", "local-b", "azure", "青丝")],
    },
  };
  fakeBackend.typed({
    inspect_tag_catalog: () => workspace,
    correct_tag_mapping: (args) => {
      const a = args as { libraryId: string; localTagId: string; correction: { kind: string; catalogId: string } };
      expect(a).toEqual({ libraryId: "b", localTagId: "local-b", correction: { kind: "use", catalogId: "blue" } });
      workspace = {
        ...workspace,
        catalog: {
          ...workspace.catalog,
          revision: 2,
          mappings: workspace.catalog.mappings.map((m) =>
            m.localTagId === a.localTagId ? { ...m, catalogId: a.correction.catalogId, basis: "corrected" } : m,
          ),
        },
      };
      return workspace;
    },
  });
  render(<TagIdentityPanel />);
  fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
  const row = await screen.findByRole("row", { name: /第二库.*青丝/ });
  await pickValue(within(row).getByRole("combobox"), "blue");
  await waitFor(() =>
    expect(within(row).getByRole<HTMLButtonElement>("button", { name: "保存对应" }).disabled).toBe(false),
  );
  fireEvent.click(within(row).getByRole("button", { name: "保存对应" }));
  const corrected = await screen.findByRole("row", { name: /第二库.*青丝.*已纠正/ });
  expect(within(corrected).getByText("青丝")).toBeTruthy();
  expect(within(corrected).getByText(/旧名称待确认/)).toBeTruthy();
  // 编号只在“详情”里，下拉选项也不带编号。
  expect(corrected.querySelectorAll("details > summary")[0]?.textContent).toBe("详情");
  for (const name of await pickerNames(within(corrected).getByRole("combobox"))) expect(name).not.toMatch(/blue|local/);
});

it.each(["inspect", "correct"])(
  "clears inspected records and discards a late %s result when safe mode changes",
  async (action) => {
    const local = {
      id: "local",
      namespace: "general" as const,
      names: [{ lang: "zh-CN", name: "封印标签" }],
      aliases: [],
      external: [],
      count: 1,
    };
    const workspace: TagCatalogWorkspace = {
      libraries: [{ library: { id: "a", name: "资料库", root: "a" }, unavailable: null }],
      catalog: {
        revision: 1,
        tags: [
          { ...local, id: "shared", defaultNames: local.names, namePreferences: [] },
          {
            ...local,
            id: "other",
            defaultNames: local.names,
            namePreferences: [],
            names: [{ lang: "zh-CN", name: "另一个身份" }],
          },
        ],
        mappings: [
          {
            libraryId: "a",
            localTagId: "local",
            catalogId: "shared",
            legacy: local,
            basis: "independent",
            nameProvenance: "pending",
          },
        ],
      },
    };
    let inspected = false;
    let finish: (workspace: TagCatalogWorkspace) => void = () => {
      throw new Error("request was not started");
    };
    const pending = new Promise<TagCatalogWorkspace>((resolve) => {
      finish = resolve;
    });
    fakeBackend.typed({
      inspect_tag_catalog: () => {
        if (!inspected) {
          inspected = true;
          return workspace;
        }
        return pending;
      },
      correct_tag_mapping: () => pending,
    });
    render(<TagIdentityPanel />);
    fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
    const row = await screen.findByRole("row", { name: /资料库.*封印标签/ });
    if (action === "correct") {
      await pickValue(within(row).getByRole("combobox"), "other");
      fireEvent.click(within(row).getByRole("button", { name: "保存对应" }));
    } else {
      fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
    }
    await act(async () => {
      await emit("safe-mode-setting", true);
      finish(workspace);
      await pending;
    });
    expect(screen.queryByRole("row", { name: /资料库.*封印标签/ })).toBeNull();
  },
);
it("refreshes inspected shared labels after a global name vocabulary event", async () => {
  const local = {
    id: "local",
    namespace: "general" as const,
    names: [{ lang: "zh-CN", name: "旧名称" }],
    aliases: [],
    external: [],
    count: 1,
  };
  let current = "默认名称";
  fakeBackend.typed({
    inspect_tag_catalog: () => ({
      libraries: [],
      catalog: {
        revision: 1,
        tags: [
          {
            ...local,
            id: "shared",
            names: [{ lang: "zh-CN", name: current }],
            defaultNames: local.names,
            namePreferences: [],
          },
        ],
        mappings: [
          {
            libraryId: "a",
            localTagId: "local",
            catalogId: "shared",
            legacy: local,
            basis: "independent",
            nameProvenance: "catalog",
          },
        ],
      },
    }),
  });
  render(<TagIdentityPanel />);
  fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
  await screen.findByText("默认名称");
  current = "新的共享名称";
  await act(async () => {
    await emit("library-event", { kind: "vocabularyChanged", libraryId: "a", revision: 1 });
  });
  await screen.findByText("新的共享名称");
});

it("offers an explicit provider publication retry without discarding the saved application mapping", async () => {
  const local = {
    id: "local",
    namespace: "general" as const,
    names: [{ lang: "zh-CN", name: "白" }],
    aliases: [],
    external: [],
    count: 1,
  };
  const workspace: TagCatalogWorkspace = {
    libraries: [{ library: { id: "b", name: "画稿库", root: "D:/art" }, unavailable: null }],
    catalog: {
      revision: 2,
      tags: [{ ...local, id: "split", defaultNames: local.names, namePreferences: [] }],
      mappings: [
        {
          libraryId: "b",
          localTagId: "local",
          catalogId: "split",
          legacy: local,
          basis: "corrected",
          nameProvenance: "catalog",
        },
      ],
    },
  };
  let attempt = 0;
  fakeBackend.typed({
    inspect_tag_catalog: () => workspace,
    publish_tag_definitions: (args) => {
      expect(args).toEqual({ libraryId: "b" });
      if (++attempt === 1) throw { code: "message", message: "标签信息未保存：磁盘已满。程序中的对应已保留，请重试。" };
      return workspace;
    },
  });
  render(<TagIdentityPanel />);
  fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
  const publish = await screen.findByRole("button", { name: "保存 画稿库 的标签信息" });
  fireEvent.click(publish);
  expect((await screen.findByRole("alert")).textContent).toContain("程序中的对应已保留");
  expect(screen.getByText(/已纠正/)).toBeTruthy();
  fireEvent.click(publish);
  await screen.findByText("标签信息已保存到图库。");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps a correction publication failure through queued and later vocabulary refreshes until an explicit retry", async () => {
  const local = {
    id: "local",
    namespace: "general" as const,
    names: [{ lang: "zh-CN", name: "白" }],
    aliases: [],
    external: [],
    count: 1,
  };
  const workspace: TagCatalogWorkspace = {
    libraries: [{ library: { id: "b", name: "画稿库", root: "D:/art" }, unavailable: null }],
    catalog: {
      revision: 2,
      tags: [
        { ...local, id: "old", defaultNames: local.names, namePreferences: [] },
        {
          ...local,
          id: "split",
          names: [{ lang: "zh-CN", name: "独立的白" }],
          defaultNames: local.names,
          namePreferences: [],
        },
      ],
      mappings: [
        {
          libraryId: "b",
          localTagId: "local",
          catalogId: "old",
          legacy: local,
          basis: "independent",
          nameProvenance: "catalog",
        },
      ],
    },
  };
  const corrected: TagCatalogWorkspace = {
    ...workspace,
    catalog: {
      ...workspace.catalog,
      revision: 3,
      mappings: [{ ...workspace.catalog.mappings[0], catalogId: "split", basis: "corrected" }],
    },
  };
  const failure =
    "标签对应已保存在程序里，但图库里的标签信息还没更新：磁盘已满。请在设置 › 标签 › 对应里重新存进图库。";
  let rejectCorrection: (reason: string) => void = () => {
    throw Error("correction did not start");
  };
  const pending = new Promise<TagCatalogWorkspace>((_, reject) => {
    rejectCorrection = reject;
  });
  let inspections = 0;
  fakeBackend.typed({
    inspect_tag_catalog: () => {
      if (++inspections === 4) throw { code: "message", message: "自动读取暂时失败" };
      return inspections === 1 ? workspace : corrected;
    },
    correct_tag_mapping: () => pending,
    publish_tag_definitions: () => corrected,
  });
  render(<TagIdentityPanel />);
  fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
  const row = await screen.findByRole("row", { name: /画稿库.*白/ });
  await pickValue(within(row).getByRole("combobox"), "split");
  fireEvent.click(within(row).getByRole("button", { name: "保存对应" }));
  await act(async () => {
    await emit("library-event", { kind: "vocabularyChanged", libraryId: "b", revision: 3 });
    rejectCorrection({ code: "message", message: failure } as never);
    await pending.catch(() => {});
  });
  await waitFor(() => expect(inspections).toBe(2));
  await screen.findByRole("row", { name: /画稿库.*白.*已纠正/ });
  expect(screen.getByRole("alert").textContent).toContain(failure);
  await act(async () => {
    await emit("library-event", { kind: "vocabularyChanged", libraryId: "b", revision: 4 });
  });
  await waitFor(() => expect(inspections).toBe(3));
  expect(screen.getByRole("alert").textContent).toContain(failure);
  await act(async () => {
    await emit("library-event", { kind: "vocabularyChanged", libraryId: "b", revision: 5 });
  });
  await waitFor(() => expect(inspections).toBe(4));
  expect(screen.getByRole("alert").textContent).toContain(failure);
  fireEvent.click(screen.getByRole("button", { name: "保存 画稿库 的标签信息" }));
  await screen.findByText("标签信息已保存到图库。");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps a correction chosen right after the rows appear, before their mount effects run", async () => {
  const local = {
    id: "local",
    namespace: "general" as const,
    names: [{ lang: "zh-CN", name: "白" }],
    aliases: [],
    external: [],
    count: 1,
  };
  const workspace: TagCatalogWorkspace = {
    libraries: [{ library: { id: "b", name: "画稿库", root: "D:/art" }, unavailable: null }],
    catalog: {
      revision: 2,
      tags: [
        { ...local, id: "old", defaultNames: local.names, namePreferences: [] },
        {
          ...local,
          id: "split",
          names: [{ lang: "zh-CN", name: "独立的白" }],
          defaultNames: local.names,
          namePreferences: [],
        },
      ],
      mappings: [
        {
          libraryId: "b",
          localTagId: "local",
          catalogId: "old",
          legacy: local,
          basis: "independent",
          nameProvenance: "catalog",
        },
      ],
    },
  };
  fakeBackend.typed({ inspect_tag_catalog: () => workspace });
  render(<TagIdentityPanel />);
  // MutationObserver 回调是微任务：在 React 提交之后、被动 effect 之前就点开选择，等同于手比挂载 effect 快。
  const opened = new Promise<HTMLElement>((done) => {
    const observer = new MutationObserver(() => {
      const select = document.querySelector<HTMLElement>(".k-select");
      if (!select) return;
      observer.disconnect();
      done(select);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
  await pickValue(await opened, "split");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const row = screen.getByRole("row", { name: /画稿库.*白/ });
  expect(within(row).getByRole("combobox").dataset.value).toBe("split");
  expect(within(row).getByRole<HTMLButtonElement>("button", { name: "保存对应" }).disabled).toBe(false);
});

it("finds a correction target by alias or external name and tells same-named tags apart", async () => {
  const tag = (id: string, name: string, more: Partial<CatalogTag> = {}): CatalogTag => ({
    id,
    namespace: "general",
    names: [{ lang: "zh-CN", name }],
    defaultNames: [],
    namePreferences: [],
    aliases: [],
    external: [],
    ...more,
  });
  const external = (name: string) => [{ vocabulary: "danbooru", name }];
  fakeBackend.typed({
    inspect_tag_catalog: (): TagCatalogWorkspace => ({
      libraries: [{ library: { id: "a", name: "资料库", root: "a" }, unavailable: null }],
      catalog: {
        revision: 1,
        tags: [
          tag("own", "蓝发"),
          tag("white-1", "白", { external: external("white_hair") }),
          tag("white-2", "白", { external: external("white_background") }),
          tag("eyes", "碧眼", { aliases: [{ lang: "zh-CN", name: "绿眼睛" }] }),
          ...["一", "二", "三", "四", "五"].map((name) => tag(`more-${name}`, `其他${name}`)),
        ],
        mappings: [
          {
            libraryId: "a",
            localTagId: "local",
            catalogId: "own",
            legacy: {
              id: "local",
              namespace: "general",
              names: [{ lang: "zh-CN", name: "蓝发" }],
              aliases: [],
              external: [],
              count: 1,
            },
            basis: "independent",
            nameProvenance: "catalog",
          },
        ],
      },
    }),
  });
  render(<TagIdentityPanel />);
  fireEvent.click(screen.getByRole("button", { name: "检查标签对应" }));
  const row = await screen.findByRole("row", { name: /资料库.*蓝发/ });
  const trigger = within(row).getByRole("combobox");
  fireEvent.click(trigger);
  const search = await screen.findByRole("combobox", { name: "查找标签" });
  fireEvent.change(search, { target: { value: "绿眼睛" } });
  expect(pickerRows().map((r) => r.name)).toEqual(["碧眼（一般）"]);
  fireEvent.change(search, { target: { value: "没有这样的" } });
  expect(screen.getByText("没有这个标签")).toBeTruthy();
  fireEvent.change(search, { target: { value: "白" } });
  expect(screen.getByText("white_hair")).toBeTruthy();
  expect(screen.getByText("white_background")).toBeTruthy();
  fireEvent.change(search, { target: { value: "white background" } });
  expect(pickerRows()).toHaveLength(1);
  await pickValue(trigger, "white-2");
  expect(trigger.dataset.value).toBe("white-2");
  expect(document.activeElement).toBe(trigger);
});
