import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { PermanentDeleteConfirm } from "./PermanentDeleteConfirm";
import { PermanentDeleteBatchConfirm } from "./PermanentDeleteBatch";

it.each([false, true])("同一轮渲染内连续确认只提交一次（多库 %s）", async (batch) => {
  const preview = { imageIds: ["a"], groups: [], token: "checked" };
  const backend = fakeBackend.typed({
    preview_permanent_delete: preview,
    preview_permanent_delete_batch: [{ libraryId: "A", preview, error: null }],
    permanent_delete: () => null,
    permanent_delete_batch: [],
  });
  const props = { onDone: vi.fn(), onCancel: vi.fn(), onError: vi.fn() };
  render(
    batch ? (
      <PermanentDeleteBatchConfirm
        {...props}
        safeMode={false}
        libraryName={(id) => id}
        selectionIsCurrent={() => true}
        targets={[{ libraryId: "A", imageId: "a", contentId: "c" }]}
      />
    ) : (
      <PermanentDeleteConfirm {...props} libraryId="A" ids={["a"]} />
    ),
  );
  const confirm = await screen.findByRole("button", { name: "永久删除 1 张" });
  await act(async () => {
    fireEvent.click(confirm);
    fireEvent.click(confirm);
  });
  expect(backend.calls(batch ? "permanent_delete_batch" : "permanent_delete")).toHaveLength(1);
  expect(props.onDone).toHaveBeenCalledTimes(1);
});
