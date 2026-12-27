import { act, fireEvent, render } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, expect, it, vi } from "vitest";
import { work } from "./PixivCollect.fixtures";
import { ORIGINAL_DWELL_MS, PixivViewerImages, usePixivViewerSource } from "./pixivViewerSource";

function Page({ id }: { id: string }) {
  const source = usePixivViewerSource(work(id), 0);
  return <PixivViewerImages source={source} shown placed={{}} scale={1} flipped={false} />;
}

afterEach(() => {
  vi.useRealTimers();
});

it("折返已解码页立即挂回原图，新节点解码前由本页预览顶住", async () => {
  mockConvertFileSrc("windows");
  vi.useFakeTimers();
  const { container, rerender } = render(<Page id="1" />);
  const original = () => container.querySelector<HTMLImageElement>(".viewer-image");
  const preview = () => container.querySelector<HTMLImageElement>(".viewer-stand-in");
  const first = original()!;
  Object.defineProperties(first, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1400 } });
  await act(async () => {
    fireEvent.load(first);
  });
  expect(preview()).toBeNull();

  rerender(<Page id="2" />);
  act(() => vi.advanceTimersByTime(ORIGINAL_DWELL_MS - 1));
  expect(original()).toBeNull();
  expect(preview()?.src).toContain("2_p0");
  act(() => vi.advanceTimersByTime(2));
  const second = original()!;
  expect(second.src).toContain("2_p0");
  const late = Promise.withResolvers<void>();
  second.decode = () => late.promise;
  fireEvent.load(second);

  rerender(<Page id="1" />);
  expect(original()?.src).toBe(first.src);
  expect(preview()?.src).toContain("1_p0");
  expect(original()?.style.visibility).toBe("hidden");
  await act(async () => {
    fireEvent.load(original()!);
  });
  await act(async () => late.resolve());
  expect(original()?.style.visibility).toBe("visible");
  expect(preview()).toBeNull();

  rerender(<Page id="2" />);
  await act(async () => {
    fireEvent.load(original()!);
  });
  rerender(<Page id="1" />);
  expect(original()?.src).toBe(first.src);
  expect(preview()?.src).toContain("1_p0");
});

it("解码失败保留预览，重试成功后才撤掉", async () => {
  mockConvertFileSrc("windows");
  const { container, getByRole } = render(<Page id="3" />);
  const original = () => container.querySelector<HTMLImageElement>(".viewer-image")!;
  const preview = () => container.querySelector<HTMLImageElement>(".viewer-stand-in");
  original().decode = () => Promise.reject(new DOMException("Decode failed", "EncodingError"));
  await act(async () => {
    fireEvent.load(original());
  });
  expect(preview()?.src).toContain("3_p0");
  fireEvent.click(getByRole("button", { name: "重试" }));
  expect(preview()?.src).toContain("3_p0");
  await act(async () => {
    fireEvent.load(original());
  });
  expect(original().style.visibility).toBe("visible");
  expect(preview()).toBeNull();
});
