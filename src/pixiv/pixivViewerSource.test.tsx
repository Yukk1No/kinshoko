import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, expect, it, vi } from "vitest";
import { work } from "./PixivCollect.fixtures";
import { loadImageSize } from "./imageSize";
import { ORIGINAL_DWELL_MS, PixivViewerImages, usePixivViewerSource } from "./pixivViewerSource";

vi.mock("./imageSize", () => ({ loadImageSize: vi.fn() }));
const measure = vi.mocked(loadImageSize);

function Page({ id }: { id: string }) {
  const source = usePixivViewerSource(work(id), 0);
  return <PixivViewerImages source={source} shown placed={{}} scale={1} flipped={false} />;
}

afterEach(() => {
  measure.mockReset();
  vi.useRealTimers();
});

function stack(id: string) {
  return work(id, { pages: [work("cover").pages[0], { ...work(id).pages[0], sourcePage: 1 }] });
}

it("预览测量失败只在本次借封面比例，折返后重新测量", async () => {
  mockConvertFileSrc("windows");
  measure.mockResolvedValueOnce(null).mockResolvedValue({ width: 400, height: 200 });
  const { result, rerender } = renderHook((page) => usePixivViewerSource(stack("retry"), page), { initialProps: 1 });
  await act(async () => {});
  expect(result.current.sized).toBe(true);
  expect(result.current.natural.height).toBe(1400);
  rerender(0);
  await act(async () => rerender(1));
  expect(measure).toHaveBeenCalledTimes(2);
  expect(result.current.natural.height).toBe(500);
});

it("预览比例最多保留最近访问的 256 项，命中会更新顺序", async () => {
  mockConvertFileSrc("windows");
  measure.mockResolvedValue({ width: 400, height: 200 });
  const { rerender } = renderHook((id) => usePixivViewerSource(stack("ratio-" + id), 1), { initialProps: 0 });
  await act(async () => {});
  for (let i = 1; i < 256; i++) await act(async () => rerender(i));
  rerender(0);
  await act(async () => rerender(256));
  rerender(0);
  expect(measure).toHaveBeenCalledTimes(257);
  await act(async () => rerender(1));
  expect(measure).toHaveBeenCalledTimes(258);
});

it("原图尺寸最多保留最近访问的 256 项，折返命中立即挂载，淘汰后仍要停留", async () => {
  mockConvertFileSrc("windows");
  vi.useFakeTimers();
  const { container, rerender } = render(<Page id="start" />);
  const original = () => container.querySelector<HTMLImageElement>(".viewer-image");
  for (let i = 0; i <= 256; i++) {
    if (i === 256) rerender(<Page id="original-0" />);
    rerender(<Page id={`original-${i}`} />);
    act(() => vi.advanceTimersByTime(ORIGINAL_DWELL_MS));
    const image = original()!;
    Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
    await act(async () => {
      fireEvent.load(image);
    });
  }
  rerender(<Page id="original-0" />);
  expect(original()?.src).toContain("original-0_p0");
  rerender(<Page id="original-1" />);
  expect(original()).toBeNull();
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
