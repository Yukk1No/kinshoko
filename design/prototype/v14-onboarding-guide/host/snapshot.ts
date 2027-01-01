// 替身截图：把此刻画面上的 DOM（连同主窗口 iframe 里的）抄一份，画成图片再裁选区。真实产品由 Windows 取屏幕像素。
// 抄的是样式与元素，字体由浏览器再选一次，细小处可能和屏幕差一点。
const asData = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const fetched = new Map<string, Promise<string>>();
/** 图片按画出来的大小缩小后再放进去，不然几十张大图会很慢。 */
async function picture(image: HTMLImageElement): Promise<string> {
  const src = image.currentSrc || image.src;
  if (!src || !image.complete || !image.naturalWidth) return BLANK;
  if (src.startsWith("data:")) return src;
  const box = image.getBoundingClientRect();
  const scale = Math.min(1, (Math.max(box.width, box.height) * devicePixelRatio) / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));
  const key = `${src}@${w}`;
  let data = fetched.get(key);
  if (!data) {
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext("2d")!.drawImage(image, 0, 0, w, h);
    data = canvas.convertToBlob({ type: "image/webp", quality: 0.92 }).then(asData);
    fetched.set(key, data);
  }
  return data;
}

function styles(doc: Document) {
  let css = "";
  for (const sheet of doc.styleSheets) {
    try {
      for (const rule of sheet.cssRules) css += `${rule.cssText}\n`;
    } catch {
      // 跨源样式表读不到；原型里没有。
    }
  }
  return css;
}

/** 教程的画是几层叠出来的，线稿还用了遮罩：先合成一张再放进去。 */
async function flatten(art: HTMLElement): Promise<string> {
  const { width, height } = art.getBoundingClientRect();
  const w = Math.max(1, Math.round(width * devicePixelRatio));
  const h = Math.max(1, Math.round(height * devicePixelRatio));
  const pen = new OffscreenCanvas(w, h).getContext("2d")!;
  pen.fillStyle = getComputedStyle(art).backgroundColor;
  pen.fillRect(0, 0, w, h);
  const line = art.querySelector("i");
  if (line) {
    const style = getComputedStyle(line);
    const mask = new Image();
    mask.src = new URL(/url\("?([^")]+)/.exec(style.maskImage)?.[1] ?? "", art.ownerDocument.baseURI).href;
    await mask.decode().catch(() => {});
    const ink = new OffscreenCanvas(w, h);
    const draw = ink.getContext("2d")!;
    draw.drawImage(mask, 0, 0, w, h);
    draw.globalCompositeOperation = "source-in";
    draw.fillStyle = style.backgroundColor;
    draw.fillRect(0, 0, w, h);
    pen.globalAlpha = Number(style.opacity);
    pen.drawImage(ink, 0, 0);
  }
  for (const layer of art.querySelectorAll("img")) {
    pen.globalAlpha = Number(getComputedStyle(layer).opacity);
    if (pen.globalAlpha && layer.naturalWidth) pen.drawImage(layer, 0, 0, w, h);
  }
  return asData(await pen.canvas.convertToBlob({ type: "image/webp", quality: 0.95 }));
}

async function copy(doc: Document, w: number, h: number, pixelRatio: number): Promise<HTMLCanvasElement> {
  const body = doc.body.cloneNode(true) as HTMLElement;
  const originals = [...doc.body.querySelectorAll("*")];
  const copies = [...body.querySelectorAll("*")];
  const jobs: Promise<unknown>[] = [];
  for (let i = 0; i < originals.length; i++) {
    const from = originals[i];
    const to = copies[i];
    const tag = from.tagName;
    if (from.parentElement?.matches(".g-art")) {
      to.remove();
      continue;
    }
    if (from.matches(".g-art") && !from.closest("[data-nosnap]")) {
      const still = doc.createElement("img");
      (to as HTMLElement).append(still);
      still.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
      jobs.push(flatten(from as HTMLElement).then((data) => still.setAttribute("src", data)));
      continue;
    }
    if (from.matches("[data-nosnap]")) {
      to.remove();
      continue;
    }
    if (from.matches(".d-sheet")) {
      const { offsetWidth, offsetHeight } = from as HTMLElement;
      (to as HTMLElement).style.cssText = `width:${offsetWidth}px;height:${offsetHeight}px;aspect-ratio:auto`;
    }
    if (tag === "SCRIPT") to.remove();
    else if (tag === "IMG") {
      to.removeAttribute("srcset");
      to.removeAttribute("loading");
      jobs.push(picture(from as HTMLImageElement).then((data) => to.setAttribute("src", data)));
    } else if (tag === "INPUT") to.setAttribute("value", (from as HTMLInputElement).value);
    else if (tag === "CANVAS") {
      const still = doc.createElement("img");
      try {
        still.src = (from as HTMLCanvasElement).toDataURL();
      } catch {
        still.src = BLANK;
      }
      still.className = from.className;
      still.style.cssText = (from as HTMLElement).style.cssText;
      to.replaceWith(still);
    } else if (tag === "IFRAME") {
      const frame = from as HTMLIFrameElement;
      const still = doc.createElement("img");
      still.className = from.className;
      still.style.cssText = `${frame.style.cssText};width:${frame.clientWidth}px;height:${frame.clientHeight}px`;
      to.replaceWith(still);
      if (frame.contentDocument && frame.clientWidth)
        jobs.push(
          copy(frame.contentDocument, frame.clientWidth, frame.clientHeight, pixelRatio).then((canvas) => {
            still.src = canvas.toDataURL();
          }),
        );
    }
    if (from.scrollTop || from.scrollLeft)
      for (const child of to.children)
        if (child instanceof HTMLElement || "style" in child)
          (child as HTMLElement).style.translate = `${-from.scrollLeft}px ${-from.scrollTop}px`;
  }
  await Promise.all(jobs);
  const attributes = [...doc.documentElement.attributes]
    .filter(({ name }) => name.startsWith("data-") || name === "class" || name === "style")
    .map(({ name, value }) => `${name}="${value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`)
    .join(" ");
  const markup = new XMLSerializer().serializeToString(body);
  const css = `${styles(doc)}\n*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}\n.d-pin{outline:0!important}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" ${attributes}>` +
    `<style>${css.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</style>` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}">` +
    `<html xmlns="http://www.w3.org/1999/xhtml" style="display:block;height:${h}px;overflow:hidden">${markup}</html></foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * pixelRatio);
  canvas.height = Math.round(h * pixelRatio);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
/** 整个屏幕，物理像素。 */
export const freeze = () => copy(document, innerWidth, innerHeight, devicePixelRatio);
