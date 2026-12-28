import { act } from "@testing-library/react";
import { vi } from "vitest";
import type { CaptureCollectReceipt } from "../bindings/CaptureCollectReceipt";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { CaptureMoveReceipt } from "../bindings/CaptureMoveReceipt";
import type { DeleteReceipt } from "../bindings/DeleteReceipt";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { SaveMemory } from "../bindings/SaveMemory";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { UndoReceipt } from "../bindings/UndoReceipt";

// 截图侧栏（#62 / #149）测试共用的替身：IPC、保存目标与记忆。各测试文件用
// `vi.mock("../ipc", async () => (await import("./CaptureHistoryPanel.fixtures")).ipcModule)` 接上。

export const now = new Date(2026, 9, 10, 14, 40).getTime();

export const entry = (id: string, minutesAgo: number, extra: Partial<CaptureEntry> = {}): CaptureEntry => ({
  id,
  width: 1600,
  height: 900,
  createdAt: now - minutesAgo * 60_000,
  pinned: false,
  collected: [],
  collectionState: "uncollected",
  ...extra,
});

export const deleteReceipt = (ids: string[], token: string | null = "tok-1"): DeleteReceipt => ({
  removedIds: ids,
  count: ids.length,
  token,
  expiresAtMs: token ? now + 8000 : null,
});

export const collectReceipt = (ids: string[], extra: Partial<CaptureCollectReceipt> = {}): CaptureCollectReceipt => ({
  requestId: "r",
  destination: { libraryId: "B", folderId: null },
  placeLabelParts: { library: "人物参考", folders: [] },
  items: ids.map((captureId) => ({
    status: "imported",
    captureId,
    reference: { libraryId: "B", imageId: `img-${captureId}` },
    placementId: `place-${captureId}`,
    folders: [],
  })),
  warnings: [],
  memory: null,
  privateSummary: false,
  ...extra,
});

export const moved = (destination: SaveDestination): CaptureMoveReceipt => ({
  status: "moved",
  requestId: "m",
  actualDestination: destination,
  reference: null,
  warnings: [],
  memory: null,
});

/** 应用壳设置里截图快捷键那一项；null 表示画师清掉了它。空态只读这一项。 */
export const shortcutView = (accelerator: string | null) =>
  ({ shortcuts: [{ action: "capture", accelerator, problem: null }] }) as unknown as ShellSettingsView;

export const ipc = {
  history: vi.fn<() => Promise<CaptureEntry[]>>(),
  settings: vi.fn(() => Promise.resolve(shortcutView("F1"))),
  pin: vi.fn((_id: string, _mode: string) => Promise.resolve()),
  copy: vi.fn((_id: string) => Promise.resolve()),
  remove: vi.fn((ids: string[]) => Promise.resolve(deleteReceipt(ids))),
  clear: vi.fn(() => Promise.resolve(deleteReceipt(["old"]))),
  undo: vi.fn((_token: string): Promise<UndoReceipt> => Promise.resolve({ restoredIds: [], clippedIds: [] })),
  forget: vi.fn((_token: string) => Promise.resolve()),
  collect: vi.fn((ids: string[], _destination: SaveDestination | null, _requestId: string) =>
    Promise.resolve(collectReceipt(ids)),
  ),
  move: vi.fn((_placementId: string, destination: SaveDestination, _requestId: string) =>
    Promise.resolve(moved(destination)),
  ),
  start: vi.fn(() => Promise.resolve()),
};

export const ipcModule = {
  captureHistory: ipc.history,
  captureUrl: (address: string) => `capture://${address}`,
  captureThumbUrl: (id: string, px: number) => `capture://${id}/thumb?w=${px}`,
  pinCapture: ipc.pin,
  copyCapture: ipc.copy,
  deleteCaptures: ipc.remove,
  clearUncollectedCaptures: ipc.clear,
  undoDeleteCaptures: ipc.undo,
  forgetCaptureUndo: ipc.forget,
  collectCaptures: ipc.collect,
  moveCollectedCapture: ipc.move,
  startCapture: ipc.start,
  shellSettings: ipc.settings,
};

const provider = (id: string, name: string) => ({
  registration: { library: { id, name, root: `D:/${id}` }, unavailable: null },
  sidebar: { folders: [] },
});
export const saving = {
  providers: [provider("A", "配色"), provider("B", "人物参考")] as unknown[],
  memory: {
    importDestination: null,
    newLibraryParent: null,
    pixivDestination: null,
    subscriptionDestination: null,
    captureDestination: { libraryId: "B", folderId: null },
  },
  accept: vi.fn(),
  reset() {
    this.providers = [provider("A", "配色"), provider("B", "人物参考")];
  },
};

/** 保存目标对话框的替身：写出标题与初值，“确认”交给 onConfirm，成功后关掉。 */
function Dialog({
  title,
  initial,
  onConfirm,
  onClose,
}: {
  title: string;
  initial: SaveDestination | null;
  onConfirm: (d: SaveDestination) => Promise<unknown>;
  onClose: () => void;
}) {
  return (
    <div role="dialog" aria-label={title} data-initial={JSON.stringify(initial)}>
      <button
        type="button"
        onClick={() =>
          void onConfirm({ libraryId: "A", folderId: "f1" }).then(onClose, (e: unknown) =>
            document.body.setAttribute("data-dialog-error", JSON.stringify(e)),
          )
        }
      >
        确认
      </button>
    </div>
  );
}

export const savingModule = {
  useSaveDestination: () => ({ providers: saving.providers, memory: saving.memory, ready: true }),
  destinationLabel: (d: SaveDestination) => `${d.libraryId} / ${d.folderId ?? "未归类"}`,
  SaveDestinationDialog: Dialog,
  folderChoices: () => [],
};

export const memoryModule = {
  acceptSaveMemoryUpdate: saving.accept,
  beginCaptureMemorySync: () => ({
    settle: (memory: SaveMemory | null) => {
      if (memory) saving.accept(memory);
    },
    cancel: () => {},
  }),
};

/** 等列表读出来（镜像读取与几次重绘）。 */
export async function settle() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

/** 卡片主体（焦点与点击落在这里）。 */
export const card = (id: string) =>
  document.querySelector<HTMLButtonElement>(`.capture-tile[data-id="${id}"] .capture-tile-open`)!;
export const tile = (id: string) => document.querySelector<HTMLElement>(`.capture-tile[data-id="${id}"]`)!;
