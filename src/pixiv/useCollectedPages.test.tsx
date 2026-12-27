import { emit } from "@tauri-apps/api/event";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { batchKey, collectedLedger } from "./collectedLedger";
import { db, prepare, setup, work } from "./PixivCollect.fixtures";
import { useCollectedPages } from "./useCollectedPages";

beforeEach(() => {
  prepare();
  setup(null);
});
afterEach(cleanup);

it("同页只读一次，刷新未返回时最后一面墙离开，等待结束并释放镜像", async () => {
  const { result } = renderHook(useCollectedPages);
  const page = [work("1")];
  const key = batchKey(page);
  let first!: () => void;
  let last!: () => void;
  act(() => {
    first = result.current.track([page, page]);
    last = result.current.track([page]);
  });
  await waitFor(() => expect(result.current.collected.has("1")).toBe(true));
  expect(db.fake.calls("subscription_collected")).toHaveLength(1);
  db.fake.on("subscription_collected", () => new Promise<never>(() => {}));
  const done = vi.fn();
  act(() => {
    void result.current.refresh(["1"]).then(done);
    first();
  });
  expect(result.current.collected.has("1")).toBe(true);
  expect(result.current.lookup.resolved.has("1")).toBe(false);
  expect(collectedLedger.snapshot(key).refreshing).toBe(true);
  expect(done).not.toHaveBeenCalled();
  act(last);
  expect(collectedLedger.snapshot(key).refreshing).toBe(false);
  expect(result.current.collected.size).toBe(0);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  db.fake.on("subscription_collected", []);
  act(() => {
    result.current.track([page]);
  });
  await waitFor(() => expect(result.current.lookup.resolved.has("1")).toBe(true));
  expect(result.current.collected.has("1")).toBe(false);
});

it("只重读相交页，失败与未收分开，卸载也结束等待", async () => {
  const { result, unmount } = renderHook(useCollectedPages);
  db.fake.on("subscription_collected", ({ works }) => (works[0].workId === "1" ? Promise.reject("offline") : []));
  act(() => {
    result.current.track([[work("1")], [work("2")]]);
  });
  await waitFor(() => expect(result.current.lookup.unreadable.has("1")).toBe(true));
  expect(result.current.lookup.resolved).toEqual(new Set(["2"]));
  db.fake.on("subscription_collected", []);
  const done = vi.fn();
  act(() => {
    void result.current.refresh(["1", "3"]).then(done);
  });
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(db.fake.calls("subscription_collected")).toHaveLength(3);
  expect(result.current.lookup.resolved).toEqual(new Set(["1", "2"]));
  db.fake.on("subscription_collected", () => new Promise<never>(() => {}));
  act(() => {
    void result.current.refresh(["2"]).then(done);
  });
  unmount();
  await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
});

it("20 页墙合并 100 次自动收图，手动变更只重读相交页，结束时每页补读一次", async () => {
  const { result } = renderHook(useCollectedPages);
  const pages = Array.from({ length: 20 }, (_, i) => [work(String(i + 1))]);
  act(() => {
    result.current.track(pages);
  });
  await waitFor(() => expect(result.current.lookup.resolved.size).toBe(20));
  const reads = () => db.fake.calls("subscription_collected");
  const status = (checking: boolean, newCount: number) => emit("subscription-status", { checking, newCount });
  await act(async () => {
    await status(true, 0);
    for (let n = 1; n <= 100; n++) await status(true, n);
  });
  expect(reads()).toHaveLength(20);
  db.stored = [];
  await act(async () => {
    void result.current.refresh(["1"]);
  });
  expect(reads()).toHaveLength(21);
  expect(reads().at(-1)?.args.works).toEqual([{ workId: "1", pageCount: 1 }]);
  expect(result.current.collected.has("1")).toBe(false);
  db.stored = [{ workId: "2", libraryId: "L", pages: [0] }];
  await act(() => status(false, 100));
  expect(reads()).toHaveLength(41);
  expect(result.current.collected.has("2")).toBe(true);
  await act(() => status(false, 100));
  expect(reads()).toHaveLength(41);
  await act(() => status(false, 101));
  expect(reads()).toHaveLength(61);
});
