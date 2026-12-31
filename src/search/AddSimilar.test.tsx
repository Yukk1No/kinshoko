import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Candidate } from "../bindings/Candidate";
import type { TagLabel } from "../bindings/TagLabel";
import { fakeBackend } from "../test/backend";
import { AddSimilar } from "./AddSimilar";

const tag = (id: string, name: string): TagLabel => ({
  id,
  namespace: "general",
  name,
  untranslated: false,
  hasExternal: true,
});
const candidate = (id: string, name: string): Candidate => ({ tag: tag(id, name), via: null, count: 1 });

async function setup() {
  const backend = fakeBackend.typed({});
  const onPick = vi.fn();
  const picker = (generation: number) => (
    <AddSimilar
      lens={{ libraryId: "L1", safe: true, generation, workspace: true }}
      to={tag("blue", "蓝发")}
      button={<button type="button">＋</button>}
      onPick={onPick}
    />
  );
  const { rerender } = render(picker(0));
  fireEvent.click(screen.getByRole("button", { name: "＋" }));
  const input = await screen.findByRole<HTMLInputElement>("combobox");
  /** 输入文字，等这次读取发出，由用例决定它何时返回什么。 */
  const startRead = async (value: string) => {
    const read = Promise.withResolvers<Candidate[]>();
    backend.on("workspace_candidates", () => read.promise);
    fireEvent.change(input, { target: { value } });
    await waitFor(() => expect(backend.calls("workspace_candidates").at(-1)?.args.text).toBe(value));
    return read;
  };
  return { backend, input, onPick, startRead, refresh: () => rerender(picker(1)) };
}

it("加相近标签读取失败后，重新输入同一个词能读到候选，只按选中的标签提交一次", async () => {
  const { backend, input, onPick, startRead } = await setup();
  const read = await startRead("水");
  await act(async () => read.reject({ code: "libraryMoveBusy" }));
  expect(screen.getByRole("alert").textContent).toBe("无法读取标签：图库正在使用中，请稍后再试");
  expect(screen.queryByText("没有匹配的标签")).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onPick).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: "" } });
  backend.on("workspace_candidates", [candidate("aqua", "水色发"), candidate("water", "水")]);
  fireEvent.change(input, { target: { value: "水" } });
  expect(screen.queryByRole("alert")).toBeNull();
  await screen.findByRole("option", { name: /水色发/ });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onPick.mock.calls).toEqual([[tag("aqua", "水色发")]]);
});

it("加相近标签时视角过期不报错也不说没有匹配，换代后重新读到候选", async () => {
  const { backend, input, onPick, startRead, refresh } = await setup();
  const read = await startRead("水");
  await act(async () => read.reject({ code: "lensChanged" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("没有匹配的标签")).toBeNull();

  backend.on("workspace_candidates", [candidate("aqua", "水色发")]);
  refresh();
  await screen.findByRole("option", { name: /水色发/ });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onPick.mock.calls).toEqual([[tag("aqua", "水色发")]]);
});

it("加相近标签时，换代前的读取迟到失败，不覆盖换代后的候选", async () => {
  const { backend, startRead, refresh } = await setup();
  const old = await startRead("水");
  backend.on("workspace_candidates", [candidate("aqua", "水色发")]);
  refresh();
  await screen.findByRole("option", { name: /水色发/ });
  await act(async () => old.reject({ code: "libraryMoveBusy" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("option", { name: /水色发/ })).toBeTruthy();
});

it("加相近标签时，读到空列表才显示没有匹配", async () => {
  const { startRead } = await setup();
  const read = await startRead("水");
  expect(screen.queryByText("没有匹配的标签")).toBeNull();
  await act(async () => read.resolve([]));
  expect(screen.getByText("没有匹配的标签")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("加相近标签时用原名或可见图库区分同名同数的候选，只提交选中那一项", async () => {
  const { onPick, startRead } = await setup();
  const read = await startRead("猫");
  await act(async () =>
    read.resolve([
      { ...candidate("ears-a", "猫耳"), sourceNames: ["ねこみみ"], libraryNames: ["收藏"] },
      { ...candidate("ears-b", "猫耳"), sourceNames: ["cat ears"], libraryNames: ["速写"] },
      { ...candidate("tail-a", "猫尾"), sourceNames: ["猫尾"], libraryNames: ["收藏"] },
      { ...candidate("tail-b", "猫尾"), sourceNames: ["猫尾"], libraryNames: ["速写"] },
    ]),
  );
  expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual([
    "猫耳原名 ねこみみ1",
    "猫耳原名 cat ears1",
    "猫尾图库 收藏1",
    "猫尾图库 速写1",
  ]);
  fireEvent.click(screen.getByRole("option", { name: /速写/ }));
  expect(onPick.mock.calls).toEqual([[tag("tail-b", "猫尾")]]);
});

it("keeps the newest candidate ID when an older same-name match arrives last", async () => {
  const { startRead, input, onPick } = await setup();
  const old = await startRead("a");
  const current = await startRead("ab");
  await act(async () => current.resolve([candidate("new", "abc")]));
  await act(async () => old.resolve([candidate("old", "abc")]));
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(onPick).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onPick.mock.calls).toEqual([[tag("new", "abc")]]);
});
