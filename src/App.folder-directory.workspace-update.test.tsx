import { beforeEach, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { backend, card, inFolder, lastQuery, row, select, status, target, tile } from "./App.folder-directory.fixtures";
import type { ConditionTree } from "./bindings/ConditionTree";
import type { WorkspaceQuery } from "./bindings/WorkspaceQuery";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});

const updated = card("sha-updated", "L2", "updated");
const fresh: ConditionTree = {
  conditions: [{ any: [{ kind: "text", text: "新条件", tags: [], similar: [], ratings: [] }], negate: false }],
};

async function search() {
  const app = backend();
  render(<App />);
  const field = await screen.findByRole("combobox", { name: "查找参考图" });
  fireEvent.change(field, { target: { value: "发型" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(1));
  return app;
}

async function notifyWorkspaceOnly(app: ReturnType<typeof backend>) {
  const latest = { ...status, revision: "r2" };
  app.on("workspace_status", latest);
  app.on("workspace_resolve", fresh);
  app.on("workspace_browse", ({ query }) => {
    const tree = (query as WorkspaceQuery).conditions;
    return {
      cards: [tree.conditions[0]?.any[0]?.kind === "text" ? updated : target],
      total: 1,
      nextCursor: null,
      status: latest,
    };
  });
  await act(async () => {
    await emit("state-changed", { topics: ["workspace"] });
    await emit("workspace-changed", latest);
  });
}

it("已在查找时只收到工作区通知，同一批图库也会按新条件更新结果", async () => {
  const app = await search();
  expect(app.calls("workspace_resolve")).toHaveLength(1);
  await waitFor(() => expect(tile(target.id)).not.toBeNull());

  await notifyWorkspaceOnly(app);

  await waitFor(() => expect(app.calls("workspace_resolve")).toHaveLength(2));
  await waitFor(() => expect(lastQuery(app).conditions).toEqual(fresh));
  await waitFor(() => expect(tile(updated.id)).not.toBeNull());
  expect(tile(target.id)).toBeNull();
});

it("跳进文件夹时只收到工作区通知，返回后按新词重新解析原条件", async () => {
  const app = await search();
  const original = app.calls("workspace_resolve")[0].args.input;
  await select(target.id);
  fireEvent.click(await row("参考 / 发型"));
  const action = await screen.findByRole("button", { name: "返回查找" });
  await waitFor(() => expect(lastQuery(app).scope).toEqual(inFolder("L2", "RH")));

  await notifyWorkspaceOnly(app);
  fireEvent.click(action);

  await waitFor(() => expect(app.calls("workspace_resolve")).toHaveLength(2));
  await waitFor(() => expect(app.calls("workspace_resolve").at(-1)?.args.input).toEqual(original));
  await waitFor(() => expect(lastQuery(app).conditions).toEqual(fresh));
  await waitFor(() => expect(tile(updated.id)).not.toBeNull());
});
