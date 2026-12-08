import { useRef, useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useViewerStage } from "./useViewerStage";

function Stage({
  itemKey,
  resetZoomOnChange,
  cropping,
}: {
  itemKey: string;
  resetZoomOnChange?: boolean;
  cropping?: boolean;
}) {
  const select = useRef<{ id: number; start: { x: number; y: number } } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const stage = useViewerStage({
    natural: { width: 4000, height: 3000 },
    itemKey,
    resetZoomOnChange,
    crop: cropping
      ? { selecting, select, setSelecting, setDragging: () => {}, setCrop: () => {}, holdsDoubleClick: true }
      : undefined,
  });
  return (
    <div
      ref={stage.ref}
      data-testid="stage"
      data-mode={stage.geometry.mode}
      data-flipped={stage.geometry.flipped}
      {...stage.stageProps}
    >
      <button type="button" onClick={stage.geometry.toggleFlip}>
        flip
      </button>
    </div>
  );
}

const mode = () => screen.getByTestId("stage").dataset.mode;
const zoom = () => fireEvent.wheel(screen.getByTestId("stage"), { deltaY: -200, clientX: 10, clientY: 10 });

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
});

describe("换了一项", () => {
  it("默认保留缩放，只取消翻转（图片页放大对比一组图）", () => {
    const { rerender } = render(<Stage itemKey="a" />);
    act(zoom);
    fireEvent.click(screen.getByText("flip"));
    expect(mode()).toBe("zoom");
    rerender(<Stage itemKey="b" />);
    expect(mode()).toBe("zoom");
    expect(screen.getByTestId("stage").dataset.flipped).toBe("false");
  });

  it("resetZoomOnChange 时回到适合窗口（订阅页换页）", () => {
    const { rerender } = render(<Stage itemKey="a" resetZoomOnChange />);
    act(zoom);
    expect(mode()).toBe("zoom");
    rerender(<Stage itemKey="b" resetZoomOnChange />);
    expect(mode()).toBe("fit");
  });
});

describe("双击", () => {
  it("没有框选时在适合窗口与 100% 之间切换", () => {
    render(<Stage itemKey="a" />);
    fireEvent.doubleClick(screen.getByTestId("stage"), { clientX: 10, clientY: 10 });
    expect(mode()).toBe("pixels");
  });

  it("框选占着双击时不切换", () => {
    render(<Stage itemKey="a" cropping />);
    fireEvent.doubleClick(screen.getByTestId("stage"), { clientX: 10, clientY: 10 });
    expect(mode()).toBe("fit");
  });
});
