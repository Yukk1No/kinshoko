// 详情面板跟着选择与查看器走：选择或正在看的图一变，面板不能无声消失，也不能留着别的图的内容。
import { empty } from "./settings/Backup.fixtures";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import type { WorkspaceSource } from "./bindings/WorkspaceSource";
import type { CommandMap } from "./bindings/commands";
import type { OpenInKinshoko } from "./bindings/OpenInKinshoko";
import { fakeBackend, shellSettings } from "./test/backend";

export const libraries = [
  { library: { id: "L1", name: "甲库", root: "A" }, unavailable: null },
  { library: { id: "L2", name: "乙库", root: "B" }, unavailable: null },
];
export const status = { revision: "r1", libraries };
export const source = (libraryId: string, imageId: string): WorkspaceSource => ({
  libraryId,
  libraryName: libraryId,
  imageId,
  unavailable: null,
  matches: true,
  deleted: false,
});
export const card = (id: string, ...sources: WorkspaceSource[]): WorkspaceCard => ({
  id,
  libraryId: sources[0].libraryId,
  imageId: sources[0].imageId,
  width: 100,
  height: 100,
  adult: false,
  sources,
});
const wallCards = [
  card("a1", source("L1", "i1")),
  card("a2", source("L1", "i2")),
  card("b1", source("L2", "j1")),
  card("both", source("L1", "m1"), source("L2", "m2")),
];
const outside = card("out", source("L1", "e1"), source("L2", "e2"));

type OverridableCommand =
  | "change_setting"
  | "edit"
  | "image"
  | "shell_settings"
  | "workspace_browse"
  | "workspace_resolve"
  | "workspace_status";
type OverrideHandler<K extends OverridableCommand> = (
  args: CommandMap[K]["args"],
) => CommandMap[K]["reply"] | Promise<CommandMap[K]["reply"]> | undefined;
/** 用例改写的回答，按命令名；返回 `undefined` 时照下面的默认回答。 */
export type Override = { [K in OverridableCommand]?: OverrideHandler<K> };

export function backend(override: Override = {}, shown = true) {
  const state = { cards: wallCards, open: null as OpenInKinshoko | null, shown, reads: [] as string[] };
  const view = () => shellSettings({ viewerBackground: "mid", inspectorOpen: state.shown });
  const browse = () => ({ cards: state.cards, total: state.cards.length, nextCursor: null, status });
  const resolveSearch = () => ({ conditions: [] });
  const changeSetting: (args: CommandMap["change_setting"]["args"]) => ReturnType<typeof view> = ({ change }) => {
    if (change.kind === "inspectorOpen") state.shown = change.open;
    return view();
  };
  const backend = fakeBackend.typed({
    safe_mode: false,
    registered_libraries: libraries,
    workspace_status: status,
    backup_status: empty,
    workspace_directories: {
      status,
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 1, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    workspace_tag_groups: [],
    selection_overview: { tags: [], folders: [], ratings: [] },
    workspace_top_tags: [],
    import_tasks: [],
    reference_groups: [],
    workspace_candidates: [],
    workspace_browse: browse,
    workspace_resolve: resolveSearch,
    workspace_card: (args) =>
      args.imageId === "m2"
        ? card("both", source("L2", "m2"), source("L1", "m1"))
        : args.imageId === "f1"
          ? card("out2", source("L1", "f1"))
          : outside,
    image: (args) => {
      const custom = override.image?.(args);
      if (custom !== undefined) return custom;
      state.reads.push(args.imageId);
      return {
        id: args.imageId,
        originalName: `${args.libraryId}/${args.imageId}`,
        width: 1,
        height: 1,
        collectedAt: 1000,
        sourceLinks: [],
        folders: [],
        note: { manual: null, sources: [] },
        deletedAt: null,
        versions: { previous: null, newer: [] },
        taggingFailure: null,
        rating: { imageId: args.imageId, suggested: null, manual: null, effective: null },
      };
    },
    catalog_image_tags: (args) => ({ image: { imageId: args.imageId, tags: [], rejected: [] }, identities: [] }),
    workspace_sidebar: { all: 1, trash: 0, folders: [] },
    take_open_request: () => {
      const next = state.open;
      state.open = null;
      return next;
    },
    take_collection_request: null,
    tagging_status: { state: "starting" },
    shell_settings: view,
    change_setting: changeSetting,
    app_info: { productName: "Kinshoko", version: "1" },
    current_library: null,
  });
  if (override.edit) {
    const custom = override.edit;
    backend.on("edit", async (args) => (await custom(args)) ?? []);
  }
  if (override.shell_settings) {
    const custom = override.shell_settings;
    backend.on("shell_settings", async (args) => {
      const answer = await custom(args);
      return answer === undefined ? view() : answer;
    });
  }
  if (override.change_setting) {
    const custom = override.change_setting;
    backend.on("change_setting", async (args) => {
      const answer = await custom(args);
      return answer === undefined ? changeSetting(args) : answer;
    });
  }
  if (override.workspace_browse) {
    const custom = override.workspace_browse;
    backend.on("workspace_browse", async (args) => {
      const answer = await custom(args);
      return answer === undefined ? browse() : answer;
    });
  }
  if (override.workspace_resolve) {
    const custom = override.workspace_resolve;
    backend.on("workspace_resolve", async (args) => {
      const answer = await custom(args);
      return answer === undefined ? resolveSearch() : answer;
    });
  }
  if (override.workspace_status) {
    const custom = override.workspace_status;
    backend.on("workspace_status", async (args) => {
      const answer = await custom(args);
      return answer === undefined ? status : answer;
    });
  }
  return state;
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

export const tile = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
export const panel = () => document.querySelector<HTMLElement>("aside.inspector");
export const opened = () => panel()?.dataset.collapsed === "false";
/** 面板里读到的文件名是“图库/图片”，所以它同时说明了整理的是哪个图库的哪一份。 */
export const shows = (name: string) =>
  waitFor(() => expect(panel()?.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe(name));
export async function start(override?: Parameters<typeof backend>[0], shown = true) {
  const state = backend(override, shown);
  render(<App />);
  await waitFor(() => expect(tile("a1")).toBeTruthy());
  await waitFor(() => expect(opened()).toBe(shown));
  return state;
}
export const wallWidth = () => tile("a1").style.width;
export const viewer = () => screen.getByRole("region", { name: "原图查看器" });
export const viewed = (src: string) =>
  waitFor(() => expect(viewer().querySelector("img")?.getAttribute("src")).toBe(`http://thumb.localhost/${src}/full`));
export async function openReference(state: ReturnType<typeof backend>, libraryId: string, imageId: string) {
  state.open = { kind: "reference", libraryId, imageId };
  await act(() => emit("open-in-kinshoko"));
  await screen.findByRole("region", { name: "原图查看器" });
  await viewed(`${libraryId}/${imageId}`);
}
