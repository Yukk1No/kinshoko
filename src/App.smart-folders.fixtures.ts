// 智能文件夹（#1191，docs/design/smart-folders.md 第 5 节）的 App 测试共用的数据与操作步骤。
// 界面挂在 SMART_FOLDERS_VISIBLE 上：用这里的数据的测试文件各自 `vi.mock("./state/smartFolders")` 把它打开，不随开关的默认值变。
import { expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { CommonTag } from "./bindings/CommonTag";
import type { ConditionTree } from "./bindings/ConditionTree";
import type { EagleSmartFolderReport } from "./bindings/EagleSmartFolderReport";
import type { SearchInput } from "./bindings/SearchInput";
import type { SmartFolder } from "./bindings/SmartFolder";
import type { SmartFolderCount } from "./bindings/SmartFolderCount";
import type { TagLabel } from "./bindings/TagLabel";
import type { Term } from "./bindings/Term";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import type { WorkspaceQuery } from "./bindings/WorkspaceQuery";
import { libraries, sidebar, backend, card, other, status, target } from "./App.folder-directory.fixtures";

export const textQuery = (text: string): SearchInput => ({
  conditions: [{ any: [{ kind: "text", text, dismissed: [] }], negate: false }],
  exact: false,
});

export const smartFolder = (
  id: string,
  name: string,
  parentId: string | null,
  ord: number,
  query: SearchInput,
  folderId: string | null = null,
): SmartFolder => ({
  id,
  name,
  parentId,
  folderId,
  ord,
  query,
  scope: { kind: "library" },
  scopeBase: { kind: "library" },
  editToken: id,
  invalidReferences: [],
});

/** 甲库（L1）的智能文件夹：横图下面有竖版；坏引用的条件里有已删除的标签。 */
export const smartFolders: SmartFolder[] = [
  smartFolder("SF1", "横图", null, 0, textQuery("横")),
  { ...smartFolder("SF1a", "竖版", "SF1", 0, textQuery("竖")), scope: { kind: "smartFolder", id: "SF1" } },
  {
    ...smartFolder("SF2", "坏引用", null, 1, textQuery("旧")),
    invalidReferences: [{ condition: 0, term: 0, kind: "tag", id: "gone" }],
  },
];
export const counts: SmartFolderCount[] = [
  { id: "SF1", count: 3 },
  { id: "SF1a", count: 1 },
  { id: "SF2", count: 0 },
];

/** 标签编号就是它的名称。 */
export const tagLabel = (name: string): TagLabel => ({
  id: name,
  namespace: "general",
  name,
  untranslated: false,
  hasExternal: true,
});
export const commonTag = (name: string, count: number): CommonTag => ({
  tag: tagLabel(name),
  count,
  cards: Array.from({ length: Math.min(count, 3) }, (_, i) => card(`sha-${name}-${i}`, "L1", `${name}-${i}`)),
});

/** 对话框的预览一次只要 12 张，图片墙要得更多：据此分开两种浏览。 */
const isPreview = (query: WorkspaceQuery) => query.limit === 12;
const queries = (app: SmartApp) => app.calls("workspace_browse").map((call) => call.args.query as WorkspaceQuery);
/** 图片墙最近一次浏览。 */
export const wallQuery = (app: SmartApp) => queries(app).findLast((query) => !isPreview(query))!;
/** 对话框最近一次预览。 */
export const previewQuery = (app: SmartApp) => queries(app).findLast(isPreview)!;

/** 条件树：文字项照原样，新几种项按输入给出（文件夹带图库）。 */
export function resolved(input: SearchInput): ConditionTree {
  return {
    conditions: input.conditions.map((c) => ({
      negate: c.negate,
      any: c.any.map((term): Term => {
        switch (term.kind) {
          case "tag":
            return { kind: "tag", tag: tagLabel(term.id), similar: [] };
          case "text":
            return { kind: "text", text: term.text, tags: [], similar: [], ratings: [] };
          case "folder":
            return { kind: "folder", id: term.id, libraryId: "L1" };
          case "collected":
            return { kind: "collected", after: 0 };
          case "sourceLink":
            return { kind: "sourceLink", text: term.text };
          case "group":
            return { kind: "group", id: term.id, tags: [] };
          default:
            return { kind: "taggingUnfinished" };
        }
      }),
    })),
  };
}

/** `counts` 给一个函数时张数由测试决定何时到。`eagleReports` 是甲库（L1）的 Eagle 转换报告。 */
export function smartApp({
  descendants = { P: 1, R: 1, PH: 0, RH: 0 },
  folders = smartFolders,
  countsReply = () => counts,
  eagleReports = [],
  cards = [other, target],
  commonTags = [],
  matches = () => cards.length,
}: {
  descendants?: Record<string, number>;
  folders?: SmartFolder[];
  countsReply?: () => SmartFolderCount[] | Promise<SmartFolderCount[]>;
  eagleReports?: EagleSmartFolderReport[];
  /** 图片墙读到的卡片；不给时照 `backend()` 的两张。 */
  cards?: WorkspaceCard[];
  /** 对话框里列出的常见标签。 */
  commonTags?: CommonTag[];
  /** 对话框的预览有几张。 */
  matches?: (query: WorkspaceQuery) => number;
} = {}) {
  const fake = backend({ cards });
  fake.on("workspace_directories", () => ({
    status,
    registrationOrder: [],
    providers: libraries.map((registration) => ({
      registration,
      sidebar,
      unassigned: 0,
      descendants,
    })),
  }));
  let list = folders;
  fake.on("smart_folders", (args) => (args.libraryId === "L1" ? list : []));
  fake.on("convert_eagle_smart_folders", (args) => (args.libraryId === "L1" ? eagleReports : []));
  fake.on("smart_folder_counts", (args) => (args.libraryId === "L1" ? countsReply() : []));
  fake.on("create_smart_folder", () => "SF9");
  fake.on("rename_smart_folder", () => null);
  fake.on("edit_smart_folder", () => null);
  fake.on("set_smart_folder_scope", () => "changed");
  fake.on("smart_folder_common_tags", () => commonTags);
  fake.on("workspace_browse", (args) => {
    const query = args.query as WorkspaceQuery;
    return { cards, total: isPreview(query) ? matches(query) : cards.length, nextCursor: null, status };
  });
  fake.on("move_smart_folder", () => "moved");
  fake.on("delete_smart_folder", (args) => ({ libraryId: args.libraryId, id: args.folderId, deletedAt: 7 }));
  fake.on("restore_smart_folder", () => null);
  fake.on("workspace_resolve", (args) => resolved(args.input as SearchInput));
  fake.on("delete_folder", () => ({ folders: [], members: [], decisions: [], eagle: [], smartRoots: [] }));
  fake.on("restore_folder", () => null);
  fake.on("move_folder", () => null);
  return Object.assign(fake, {
    setFolders: (next: SmartFolder[]) => {
      list = next;
    },
  });
}

export type SmartApp = ReturnType<typeof smartApp>;

/** 点甲库（L1）的标题：进入这个图库，托盘展开。 */
export async function openL1() {
  fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[0] as HTMLElement);
}

/** 甲库（L1）的目录：智能文件夹和文件夹在同一棵树里。两个图库同名，L1 在前。 */
export const smartNav = async () =>
  (await screen.findAllByRole("navigation", { name: "甲库的目录" }))[0] as HTMLElement;

/** 智能文件夹的那一行（按钮）；张数到了以后无障碍名称带张数。 */
export async function smartRow(name: string) {
  const nav = await smartNav();
  return waitFor(() => {
    const found = within(nav)
      .getAllByRole("button")
      .find((button) => button.dataset.smart !== undefined && button.textContent?.startsWith(name));
    expect(found).toBeTruthy();
    return found as HTMLButtonElement;
  });
}

export async function menuItem(row: HTMLElement, name: string) {
  fireEvent.contextMenu(row);
  return screen.findByRole("menuitem", { name });
}

export async function type(text: string) {
  const field = await screen.findByRole("combobox", { name: "查找参考图" });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
}

/** 墙上这次浏览的条件（查找框里的，不含智能文件夹自己的）。 */
export const boxConditions = (fake: SmartApp) => wallQuery(fake).conditions.conditions;

export const chips = () => [...document.querySelectorAll(".topbar .is-condition")].map((li) => li.textContent);

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}

/** 新建、编辑共用的对话框里要用的几样。 */
export function dialogParts(dialog: HTMLElement) {
  const inside = within(dialog);
  return {
    name: inside.getByRole<HTMLInputElement>("textbox", { name: "名称" }),
    place: inside.getByRole("button", { name: "放在" }),
    conditions: inside.getByRole<HTMLInputElement>("combobox", { name: "条件" }),
    confirm: inside.getByRole<HTMLButtonElement>("button", { name: /^(新建|保存)$/ }),
    cancel: inside.getByRole<HTMLButtonElement>("button", { name: "取消" }),
    chips: () => [...dialog.querySelectorAll(".is-condition")].map((li) => li.textContent),
    /** 在条件里写一段文字，回车加上。 */
    write: (text: string) => {
      const field = inside.getByRole("combobox", { name: "条件" });
      fireEvent.change(field, { target: { value: text } });
      fireEvent.keyDown(field, { key: "Enter" });
    },
  };
}
export const newDialog = () => screen.findByRole("dialog", { name: "新建智能文件夹" });
export const saveDialog = () => screen.findByRole("dialog", { name: "存为智能文件夹" });
export const editDialog = () => screen.findByRole("dialog", { name: "编辑条件" });

/** 查找框里写一个词，点张数，选“存为智能文件夹…”；`library` 是在全部图片里挑第几个图库。 */
export async function saveAsDialog(fake: SmartApp, library?: number) {
  await type("手");
  await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
  fireEvent.click(await screen.findByRole("button", { name: "存为智能文件夹" }));
  if (library === undefined) fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹…" }));
  else {
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    fireEvent.click((await screen.findAllByRole("menuitem", { name: "甲库" }))[library] as HTMLElement);
  }
  return saveDialog();
}
