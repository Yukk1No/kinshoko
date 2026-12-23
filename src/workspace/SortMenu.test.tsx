import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { SortSpec } from "../bindings/SortSpec";
import { SortMenu } from "./SortMenu";
import { SORT_STORAGE_KEY, readStoredSort, useWorkspaceSort } from "./useWorkspaceSort";

function SortHarness({ scope = { kind: "all" as const } }: { scope?: { kind: "all" } | { kind: "trash" } }) {
  const { sort, setSort } = useWorkspaceSort();
  return (
    <div>
      <SortMenu sort={sort} onChange={setSort} scope={scope} />
      <output data-testid="active-sort">{JSON.stringify(sort)}</output>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe("useWorkspaceSort", () => {
  it("returns null for empty or corrupted storage and persists valid SortSpec across remounts", () => {
    expect(readStoredSort()).toBeNull();
    localStorage.setItem(SORT_STORAGE_KEY, "{not-json");
    expect(readStoredSort()).toBeNull();
    localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify({ field: "bogus", direction: "asc" }));
    expect(readStoredSort()).toBeNull();

    localStorage.removeItem(SORT_STORAGE_KEY);
    const { unmount } = render(<SortHarness />);
    expect(screen.getByTestId("active-sort").textContent).toBe("null");

    fireEvent.click(screen.getByRole("button", { name: "排序方式" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "文件大小" }));
    expect(screen.getByTestId("active-sort").textContent).toBe(
      JSON.stringify({ field: "fileSize", direction: "desc" }),
    );
    expect(readStoredSort()).toEqual({ field: "fileSize", direction: "desc" });

    unmount();
    render(<SortHarness />);
    expect(screen.getByTestId("active-sort").textContent).toBe(
      JSON.stringify({ field: "fileSize", direction: "desc" }),
    );
  });
});

describe("SortMenu", () => {
  it("switches fields and directions and normalizes live default importedAt+desc to null", () => {
    const onChange = vi.fn<(next: SortSpec | null) => void>();
    const { rerender } = render(<SortMenu sort={null} onChange={onChange} scope={{ kind: "all" }} />);

    fireEvent.click(screen.getByRole("button", { name: "排序方式" }));
    expect(screen.queryByRole("menuitemradio", { name: "删除时间" })).toBeNull();
    expect(screen.getByRole("menuitemradio", { name: "导入时间" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemradio", { name: "降序" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("menuitemradio", { name: "分辨率" }));
    expect(onChange).toHaveBeenLastCalledWith({ field: "resolution", direction: "desc" });

    rerender(
      <SortMenu sort={{ field: "resolution", direction: "desc" }} onChange={onChange} scope={{ kind: "all" }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "排序方式" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "升序" }));
    expect(onChange).toHaveBeenLastCalledWith({ field: "resolution", direction: "asc" });

    rerender(<SortMenu sort={{ field: "importedAt", direction: "asc" }} onChange={onChange} scope={{ kind: "all" }} />);
    fireEvent.click(screen.getByRole("button", { name: "排序方式" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "降序" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("shows deletion time as default in Trash and supports explicit field overrides", () => {
    const onChange = vi.fn<(next: SortSpec | null) => void>();
    const { rerender } = render(<SortMenu sort={null} onChange={onChange} scope={{ kind: "trash" }} />);

    fireEvent.click(screen.getByRole("button", { name: "排序方式" }));
    expect(screen.getByRole("menuitemradio", { name: "删除时间" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemradio", { name: "升序" }).getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(screen.getByRole("menuitemradio", { name: "文件名" }));
    expect(onChange).toHaveBeenLastCalledWith({ field: "filename", direction: "desc" });

    rerender(
      <SortMenu sort={{ field: "filename", direction: "desc" }} onChange={onChange} scope={{ kind: "trash" }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "排序方式" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "删除时间" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
