import { renderHook, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { fakeBackend } from "../test/backend";
import { useGuideWorkspace } from "./useGuideWorkspace";

it("distinguishes unresolved, empty and matching filters and reports an early pick without content", async () => {
  const backend = fakeBackend.typed({ report_guide_workspace: null });
  const start = { text: false, color: false, count: 8 as number | null, selected: false };
  const view = renderHook(useGuideWorkspace, { initialProps: start });
  expect(backend.calls()).toEqual([]);
  view.rerender({ ...start, selected: true });
  view.rerender({ ...start, text: true, count: null });
  view.rerender({ ...start, text: true, count: 0 });
  view.rerender({ ...start, color: true });
  view.rerender({ ...start, text: true, count: null });
  view.rerender({ ...start, text: true });
  view.rerender(start);
  await waitFor(() =>
    expect(backend.calls("report_guide_workspace").map((call) => call.args)).toEqual([
      { workspace: { selected: true, search: "clear" } },
      { workspace: { selected: false, search: "pending" } },
      { workspace: { selected: false, search: "empty" } },
      { workspace: { selected: false, search: "matched" } },
      { workspace: { selected: false, search: "pending" } },
      { workspace: { selected: false, search: "matched" } },
      { workspace: { selected: false, search: "clear" } },
    ]),
  );
  view.unmount();
});

it("clears the live selection and search when the workspace goes away", async () => {
  const backend = fakeBackend.typed({ report_guide_workspace: null });
  const view = renderHook(() => useGuideWorkspace({ text: true, color: false, count: 1, selected: true }));
  view.unmount();
  await waitFor(() =>
    expect(backend.calls("report_guide_workspace").map((call) => call.args)).toEqual([
      { workspace: { selected: true, search: "matched" } },
      { workspace: { selected: false, search: "clear" } },
    ]),
  );
});
