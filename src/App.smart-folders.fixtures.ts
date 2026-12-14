// 智能文件夹（#1191，docs/design/smart-folders.md 第 5 节）的 App 测试共用的数据与操作步骤。
// 界面挂在 SMART_FOLDERS_VISIBLE 上：用这里的数据的测试文件各自 `vi.mock("./state/smartFolders")` 把它打开，不随开关的默认值变。
import { expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ConditionTree } from "./bindings/ConditionTree";
import type { EagleSmartFolderReport } from "./bindings/EagleSmartFolderReport";
import type { SearchInput } from "./bindings/SearchInput";
import type { SmartFolder } from "./bindings/SmartFolder";
import type { SmartFolderCount } from "./bindings/SmartFolderCount";
import type { Term } from "./bindings/Term";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import { backend, lastQuery } from "./App.folder-directory.fixtures";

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
  invalidReferences: [],
});

/** 甲库（L1）的智能文件夹：横图下面有竖版；坏引用的条件里有已删除的标签。 */
export const smartFolders: SmartFolder[] = [
  smartFolder("SF1", "横图", null, 0, textQuery("横")),
  smartFolder("SF1a", "竖版", "SF1", 0, textQuery("竖")),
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

/** 条件树：文字项照原样，新几种项按输入给出（文件夹带图库）。 */
export function resolved(input: SearchInput): ConditionTree {
  return {
    conditions: input.conditions.map((c) => ({
      negate: c.negate,
      any: c.any.map((term): Term => {
        switch (term.kind) {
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
  folders = smartFolders,
  countsReply = () => counts,
  eagleReports = [],
  cards,
}: {
  folders?: SmartFolder[];
  countsReply?: () => SmartFolderCount[] | Promise<SmartFolderCount[]>;
  eagleReports?: EagleSmartFolderReport[];
  /** 图片墙读到的卡片；不给时照 `backend()` 的两张。 */
  cards?: WorkspaceCard[];
} = {}) {
  const fake = backend({ cards });
  let list = folders;
  fake.on("smart_folders", (args) => (args.libraryId === "L1" ? list : []));
  fake.on("convert_eagle_smart_folders", (args) => (args.libraryId === "L1" ? eagleReports : []));
  fake.on("smart_folder_counts", (args) => (args.libraryId === "L1" ? countsReply() : []));
  fake.on("create_smart_folder", () => "SF9");
  fake.on("rename_smart_folder", () => null);
  fake.on("update_smart_folder_query", () => null);
  fake.on("move_smart_folder", () => null);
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
export const boxConditions = (fake: SmartApp) => lastQuery(fake).conditions.conditions;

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
