// 详情面板文件夹目录（#519）的 App 测试共用的数据与操作步骤。
import { empty } from "./settings/Backup.fixtures";
import { expect } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import type { FolderNode } from "./bindings/FolderNode";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import { fakeBackend, shellSettings } from "./test/backend";

export const node = (id: string, name: string, children: FolderNode[] = []): FolderNode => ({
  id,
  name,
  count: 1,
  children,
});
// 两个图库的名字、文件夹编号与名字故意相同。
export const folders = [node("P", "人物", [node("PH", "发型")]), node("R", "参考", [node("RH", "发型")])];
export const sidebar = { all: 2, trash: 0, folders };
export const libraries = [
  { library: { id: "L1", name: "甲库", root: "A" }, unavailable: null },
  { library: { id: "L2", name: "甲库", root: "B" }, unavailable: null },
];
export const status = { revision: "r1", libraries };
// 卡片编号与图库里的图片编号不同，和真后端一样。
export const card = (sha: string, libraryId: string, imageId: string): WorkspaceCard => ({
  id: sha,
  libraryId,
  imageId,
  width: 100,
  height: 100,
  adult: false,
  sources: [{ libraryId, libraryName: libraryId, imageId, unavailable: null, matches: true, deleted: false }],
});
export const other = card("sha-other", "L1", "i1");
export const target = card("sha-target", "L2", "j9");

export type Options = {
  folders?: string[];
  deletedAt?: number | null;
  cards?: WorkspaceCard[];
  manualNotes?: ReadonlyMap<string, string>;
};

export function backend({
  folders: held = ["PH", "RH"],
  deletedAt = null,
  cards = [other, target],
  manualNotes,
}: Options = {}) {
  return fakeBackend.typed({
    safe_mode: false,
    registered_libraries: libraries,
    workspace_status: status,
    backup_status: empty,
    workspace_directories: {
      status,
      registrationOrder: [],
      providers: libraries.map((registration) => ({ registration, sidebar, unassigned: 0, descendants: {} })),
    },
    workspace_sidebar: sidebar,
    workspace_tag_groups: [],
    workspace_top_tags: [],
    import_tasks: [],
    reference_groups: [],
    workspace_candidates: [],
    workspace_browse: { cards, total: cards.length, nextCursor: null, status },
    workspace_resolve: { conditions: [{ negate: false, any: [{ kind: "taggingUnfinished" }] }] },
    image: (args) => ({
      id: args.imageId,
      originalName: `${args.libraryId}/${args.imageId}`,
      width: 1,
      height: 1,
      collectedAt: 0,
      sourceLinks: [],
      folders: held.map((id) => ({ id, name: id === "P" ? "人物" : "发型" })),
      note: { manual: manualNotes?.get(args.libraryId) ?? null, sources: [] },
      deletedAt,
      versions: { previous: null, newer: [] },
      taggingFailure: null,
      rating: { imageId: args.imageId, suggested: null, manual: null, effective: null },
    }),
    catalog_image_tags: (args) => ({ image: { imageId: args.imageId, tags: [], rejected: [] }, identities: [] }),
    take_open_request: null,
    take_collection_request: null,
    tagging_status: { state: "starting" },
    shell_settings: shellSettings({ inspectorOpen: true }),
    app_info: { productName: "Kinshoko", version: "1" },
    current_library: null,
  });
}

export const tile = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
export const block = () => document.querySelector<HTMLElement>(".selection-folders");
export const rows = () => [...document.querySelectorAll(".selection-folders li")].map((li) => li.textContent);
export async function select(id: string, clientX = 0) {
  await waitFor(() => expect(tile(id)).toBeTruthy());
  fireEvent.pointerDown(tile(id), { button: 0, clientX });
  fireEvent.click(tile(id), { detail: 1, clientX });
  await waitFor(() => expect(document.querySelector(".insp-file-name, .insp-file-original")).toBeTruthy());
}
export const row = (path: string) =>
  waitFor(() => {
    const found = [...document.querySelectorAll<HTMLButtonElement>(".selection-folders button")].find(
      (button) => button.textContent === path,
    );
    expect(found).toBeTruthy();
    return found!;
  });
export const scopes = (app: ReturnType<typeof backend>) =>
  app.calls("workspace_browse").map((call) => (call.args.query as { scope: unknown }).scope);
export const lastQuery = (app: ReturnType<typeof backend>) =>
  // 没选图时详情里的“最近收进”也走这条命令，每次只读 6 张，不算图片墙的查询。
  app
    .calls("workspace_browse")
    .filter((call) => (call.args.query as { limit?: number }).limit !== 6)
    .at(-1)!.args.query as { scope: unknown; conditions: { conditions: unknown[] } };
export const inFolder = (libraryId: string, id: string) => ({
  kind: "library",
  libraryId,
  scope: { kind: "folderTree", id },
});
