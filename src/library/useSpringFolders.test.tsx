import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { FileDragTracker, SPRING_OPEN_MS, type DropFolder } from "./fileDrag";
import { useSpringFolders } from "./useSpringFolders";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const folder = (id: string): DropFolder => ({ libraryId: "L", folderId: id, library: "参考", path: [id] });
const files = { dataTransfer: { types: ["Files"] } };
const FOLDED = new Set(["A"]);

/** 折起的 A 与没有子文件夹的 B；`viewed` 是正在看的文件夹。 */
function Tree({ dragging, viewed = null }: { dragging: boolean; viewed?: DropFolder | null }) {
  const { into, hovered, sprung, count } = useSpringFolders("L", FOLDED);
  return (
    <section data-library-id="L">
      <button type="button" data-folder-id="A">
        A
      </button>
      <button type="button" data-folder-id="B">
        B
      </button>
      <output>{JSON.stringify({ into, hovered, sprung: [...sprung], count })}</output>
      {dragging && (
        <FileDragTracker count={3} viewed={viewed} library="参考" folderAt={(at) => folder(at.folderId ?? "")} />
      )}
    </section>
  );
}
const state = () => JSON.parse(screen.getByRole("status").textContent!);
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it("停够时间才展开折起的文件夹，移开就重新算；拖动结束回到原样", () => {
  const { rerender } = render(<Tree dragging />);
  fireEvent.dragOver(screen.getByText("A"), files);
  expect(state()).toEqual({ into: "A", hovered: true, sprung: [], count: 3 });
  wait(SPRING_OPEN_MS - 1);
  fireEvent.dragOver(screen.getByText("B"), files);
  wait(SPRING_OPEN_MS);
  expect(state()).toMatchObject({ into: "B", sprung: [] });
  fireEvent.dragOver(screen.getByText("A"), files);
  wait(SPRING_OPEN_MS);
  expect(state()).toMatchObject({ into: "A", sprung: ["A"] });
  // 展开后移到别的行，它留着开着，免得刚露出来的子文件夹又缩回去。
  fireEvent.dragOver(screen.getByText("B"), files);
  expect(state()).toMatchObject({ into: "B", sprung: ["A"] });
  rerender(<Tree dragging={false} />);
  expect(state()).toEqual({ into: null, hovered: false, sprung: [] });
});

it("正在看的文件夹只标成落点，没有指着它就不展开", () => {
  render(<Tree dragging viewed={folder("A")} />);
  expect(state()).toMatchObject({ into: "A", hovered: false });
  wait(SPRING_OPEN_MS * 2);
  expect(state()).toMatchObject({ sprung: [] });
});
