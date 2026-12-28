import { emit } from "@tauri-apps/api/event";
import { waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { SmartFolder } from "../bindings/SmartFolder";
import { fakeBackend } from "../test/backend";
import { refreshSmartFolders, smartFoldersMirror as mirror } from "./smartFolders";

const folder: SmartFolder = {
  id: "SF1",
  name: "A",
  parentId: null,
  folderId: null,
  scope: { kind: "library" },
  scopeBase: { kind: "library" },
  editToken: "v1",
  ord: 0,
  query: { conditions: [], exact: false },
  invalidReferences: [],
};

const change = (kind: string, id: string) =>
  emit("state-changed", { topics: [kind, `${kind}:${id}`, `library:${id}`] });

it("连续进度不会作废慢首读，也不会在首读完成后重读列表", async () => {
  const first = Promise.withResolvers<SmartFolder[]>();
  const fake = fakeBackend.typed({ smart_folders: () => first.promise });
  const stop = mirror.subscribe("L1", vi.fn());
  try {
    await waitFor(() => expect(fake.calls("smart_folders")).toHaveLength(1));
    for (let i = 0; i < 20; i++) await change("task-progress", "L1");
    first.resolve([folder]);
    await waitFor(() => expect(mirror.snapshot("L1").value).toEqual([folder]));
    await change("task-progress", "L1");
    expect(fake.calls("smart_folders")).toHaveLength(1);
  } finally {
    stop();
  }
});

it("数据变化只重读对应图库，工作区变化重读所有订阅中的图库", async () => {
  const fake = fakeBackend.typed({ smart_folders: [] });
  const stop1 = mirror.subscribe("L1", vi.fn());
  const stop2 = mirror.subscribe("L2", vi.fn());
  const reads = () => fake.calls("smart_folders").map(({ args }) => args.libraryId);
  try {
    await waitFor(() => expect(reads()).toEqual(["L1", "L2"]));
    await change("library-list", "L2");
    await change("library-images", "L1");
    await change("vocabulary", "L2");
    expect(reads()).toEqual(["L1", "L2", "L2", "L1", "L2"]);
    await emit("state-changed", { topics: ["workspace"] });
    expect(reads()).toEqual(["L1", "L2", "L2", "L1", "L2", "L1", "L2"]);
  } finally {
    stop1();
    stop2();
  }
});

it("在途读取不挡住写后重读，迟到的结果也不能覆盖 accept", async () => {
  const slow = Promise.withResolvers<SmartFolder[]>();
  const fake = fakeBackend.typed({ smart_folders: () => slow.promise });
  const stop = mirror.subscribe("L1", vi.fn());
  try {
    await waitFor(() => expect(fake.calls("smart_folders")).toHaveLength(1));
    fake.on("smart_folders", [folder]);
    refreshSmartFolders("L1");
    await waitFor(() => expect(mirror.snapshot("L1").value).toEqual([folder]));
    const renamed = { ...folder, name: "B" };
    mirror.accept("L1", [renamed]);
    slow.resolve([]);
    await waitFor(() => expect(mirror.snapshot("L1").refreshing).toBe(false));
    expect(mirror.snapshot("L1").value).toEqual([renamed]);
  } finally {
    stop();
  }
});
