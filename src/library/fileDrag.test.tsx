import { Profiler } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FileDragTracker, SPRING_OPEN_MS, type DropFolder } from "./fileDrag";
import { useSpringFolders } from "./useSpringFolders";

const folded = new Set(["one"]);
const folder = (libraryId: string, folderId: string): DropFolder => ({
  libraryId,
  folderId,
  library: libraryId,
  path: [folderId],
});

function Tree({ id }: { id: string }) {
  const { into, hovered, sprung, count } = useSpringFolders(id, folded);
  return (
    <section data-library-id={id}>
      <button type="button" data-folder-id="one">
        {id}1
      </button>
      <button type="button" data-folder-id="two">
        {id}2
      </button>
      <button type="button" data-folder-id="smart" data-smart="">
        {id}S
      </button>
      <output aria-label={id}>{JSON.stringify({ into, hovered, sprung: [...sprung], count })}</output>
    </section>
  );
}

const over = (row: string) => fireEvent.dragOver(screen.getByText(row), { dataTransfer: { types: ["Files"] } });
const state = (id: string) => JSON.parse(screen.getByLabelText(id).textContent!);
const tracker = (count = 3, library = "A") => (
  <FileDragTracker
    count={count}
    library={library}
    viewed={folder("A", "one")}
    folderAt={({ libraryId, folderId }) => (folderId ? folder(libraryId, folderId) : null)}
  />
);

it("外拖同库换行只更新该库，跨库只更新新旧落点所在的图库", () => {
  const updated = new Set<string>();
  render(
    <>
      {["A", "B", "C"].map((id) => (
        <Profiler key={id} id={id} onRender={() => updated.add(id)}>
          <Tree id={id} />
        </Profiler>
      ))}
    </>,
  );
  const { rerender } = render(tracker());
  expect(state("A")).toMatchObject({ into: "one", hovered: false });
  updated.clear();
  over("A1");
  expect(state("A")).toMatchObject({ into: "one", hovered: true, count: 3 });
  expect(updated).toEqual(new Set(["A"]));
  updated.clear();
  over("A2");
  expect(state("A").into).toBe("two");
  expect(updated).toEqual(new Set(["A"]));
  updated.clear();
  over("B2");
  expect(state("A").into).toBeNull();
  expect(state("B")).toMatchObject({ into: "two", hovered: true, count: 3 });
  expect(updated).toEqual(new Set(["A", "B"]));
  updated.clear();
  rerender(tracker(3, "renamed"));
  expect(updated.size).toBe(0);
  rerender(tracker(4, "renamed"));
  expect(state("B").count).toBe(4);
  expect(updated).toEqual(new Set(["B"]));
});

it("跨库和智能文件夹拒收会取消等待，已临时展开的目录留到拖动结束", () => {
  vi.useFakeTimers();
  try {
    render(
      <>
        <Tree id="A" />
        <Tree id="B" />
      </>,
    );
    const { unmount } = render(tracker());
    over("A1");
    act(() => vi.advanceTimersByTime(SPRING_OPEN_MS));
    over("B1");
    act(() => vi.advanceTimersByTime(SPRING_OPEN_MS - 1));
    over("BS");
    act(() => vi.advanceTimersByTime(SPRING_OPEN_MS));
    expect(state("A")).toMatchObject({ into: null, sprung: ["one"] });
    expect(state("B")).toMatchObject({ into: null, sprung: [] });
    expect(screen.getByText("BS").hasAttribute("data-refuse")).toBe(true);
    unmount();
    expect(state("A").sprung).toEqual([]);
    expect(screen.getByText("BS").hasAttribute("data-refuse")).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
