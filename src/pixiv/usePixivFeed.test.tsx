import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { FeedView } from "./FeedView";
import { db, prepare, setup, work } from "./PixivCollect.fixtures";
import { useCollect } from "./useCollect";
import { FeedbackContext, useFeedback } from "./useFeedback";
import { usePixivFeed } from "./usePixivFeed";

let more: () => void;
vi.mock("./WallView", () => ({
  WallView: ({ onNearEnd }: { onNearEnd: () => void }) => {
    more = onNearEnd;
    return null;
  },
}));

beforeEach(() => {
  prepare();
  setup({ libraryId: "L", folderId: "F" });
});
afterEach(cleanup);

it("keeps collection busy across an append until the original ledger refresh completes", async () => {
  const item = work("2");
  const refresh = Promise.withResolvers<[]>();
  db.fake.on("subscription_browse", ({ next }) =>
    next ? { works: [work("3")], next: null } : { works: [item], next: "page2" },
  );
  let collecting!: ReturnType<typeof useCollect>;
  function Wall() {
    collecting = useCollect(null);
    return <FeedView feed={{ kind: "following" }} collecting={collecting} safe={false} empty={null} />;
  }
  render(
    <SaveDestinationProvider safe={false}>
      <Wall />
    </SaveDestinationProvider>,
  );
  await waitFor(() => expect(collecting.lookup.resolved.has("2")).toBe(true));
  db.fake.on("subscription_collected", ({ works }) => (works[0].workId === "2" ? refresh.promise : []));
  await act(async () => {
    collecting.collect(item);
  });
  expect(collecting.busy.has("2")).toBe(true);
  expect(collecting.lookup.resolved.has("2")).toBe(false);
  await act(async () => more());
  await waitFor(() => expect(collecting.lookup.resolved.has("3")).toBe(true));
  expect(collecting.busy.has("2")).toBe(true);
  await act(async () => refresh.resolve([]));
  await waitFor(() => expect(collecting.busy.has("2")).toBe(false));
  expect(db.fake.calls("subscription_collected")).toHaveLength(3);
});

it("deduplicates only incoming works and advances past an entirely repeated page", async () => {
  db.fake.on("subscription_browse", ({ next }) => {
    if (!next) return { works: [work("1"), work("1")], next: "duplicate" };
    if (next === "duplicate") return { works: [work("1")], next: "new" };
    return { works: [work("1"), work("2"), work("2")], next: null };
  });
  const { result } = renderHook(() => usePixivFeed({ kind: "following" }));
  await waitFor(() => expect(result.current.pages).toBe(1));
  const { works, batches } = result.current;
  const readId = vi.fn(() => "1");
  Object.defineProperty(works[0], "id", { get: readId });
  await act(async () => result.current.more());
  expect(readId).not.toHaveBeenCalled();
  expect(result.current.works).toBe(works);
  expect(result.current.batches).toBe(batches);
  expect(result.current.pages).toBe(2);
  await act(async () => result.current.more());
  expect(readId).not.toHaveBeenCalled();
  expect(result.current.works.map((w) => w.id)).toEqual(["1", "2"]);
  expect(result.current.batches).toHaveLength(2);
  expect(result.current.done).toBe(true);
});

it("releases failed and superseded reads without letting stale pages seed the new stream", async () => {
  const feedback = renderHook(() => useFeedback()).result.current;
  const beginBookmarkRead = vi.fn(() => Object.assign(vi.fn(), { finish: vi.fn() }));
  const value = { ...feedback, beginBookmarkRead };
  const late = Promise.withResolvers<{ works: ReturnType<typeof work>[]; next: null }>();
  db.fake.on("subscription_browse", () => Promise.reject("offline"));
  const { result, rerender } = renderHook((word) => usePixivFeed({ kind: "search", word }), {
    initialProps: "old",
    wrapper: ({ children }) => <FeedbackContext value={value}>{children}</FeedbackContext>,
  });
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(beginBookmarkRead.mock.results[0].value.finish).toHaveBeenCalledOnce();
  db.fake.on("subscription_browse", () => late.promise);
  act(() => result.current.retry());
  const stale = beginBookmarkRead.mock.results[1].value;
  db.fake.on("subscription_browse", ({ next }) =>
    next ? { works: [work("2")], next: null } : { works: [work("1")], next: "more" },
  );
  rerender("new");
  expect(stale.finish).toHaveBeenCalledOnce();
  await waitFor(() => expect(result.current.pages).toBe(1));
  await act(async () => late.resolve({ works: [work("2")], next: null }));
  expect(stale).not.toHaveBeenCalled();
  expect(result.current.works.map((w) => w.id)).toEqual(["1"]);
  await act(async () => result.current.more());
  expect(result.current.works.map((w) => w.id)).toEqual(["1", "2"]);
});
