/** Read the intrinsic dimensions and detach the image when its last consumer leaves. */
export function loadImageSize(src: string, signal: AbortSignal): Promise<{ width: number; height: number } | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const finish = (size: { width: number; height: number } | null) => {
      img.onload = img.onerror = null;
      signal.removeEventListener("abort", cancel);
      resolve(size);
    };
    const cancel = () => {
      finish(null);
      img.removeAttribute("src");
    };
    signal.addEventListener("abort", cancel, { once: true });
    img.decoding = "async";
    img.onload = () => finish({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => finish(null);
    img.src = src;
  });
}
