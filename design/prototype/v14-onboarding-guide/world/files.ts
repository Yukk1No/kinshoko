// 画师自己选的图：缩到 2000 像素以内，算出几种主要颜色，原样留在浏览器的 IndexedDB 里，再交给开发服务器按地址提供。
import { lch, toHex } from "../../../../src/colors/oklab";
import { change, type DiskFile, type Found, uid, world } from "./store";

const LONG = 2000;
let opening: Promise<IDBDatabase> | null = null;
const database = () =>
  (opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("kinshoko-v14-guide", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("blobs");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
async function keep(id: string, blob: Blob) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const work = db.transaction("blobs", "readwrite");
    work.objectStore("blobs").put(blob, id);
    work.oncomplete = () => resolve();
    work.onerror = () => reject(work.error);
  });
}
async function kept(id: string) {
  const db = await database();
  return new Promise<Blob | undefined>((resolve) => {
    const request = db.transaction("blobs").objectStore("blobs").get(id);
    request.onsuccess = () => resolve(request.result as Blob | undefined);
    request.onerror = () => resolve(undefined);
  });
}
const upload = (id: string, blob: Blob) =>
  fetch(`/__blob/${id}`, { method: "PUT", body: blob, headers: { "Content-Type": blob.type || "image/png" } });
export async function savePicture(id: string, blob: Blob) {
  await Promise.all([keep(id, blob).catch(() => {}), upload(id, blob)]);
}
/** 开发服务器重启过：把浏览器里留的图补传回去。 */
export async function restoreUploads() {
  const ids = new Set([
    ...world.disk.map((file) => file.blob),
    ...world.pictures.map((one) => one.id.slice(one.id.lastIndexOf("-") + 1)).filter((id) => !/^a\d+$/.test(id)),
    ...world.shots.map((shot) => shot.id),
  ]);
  await Promise.all(
    [...ids].map(async (id) => {
      if ((await fetch(`/__blob/${id}`, { method: "HEAD" })).ok) return;
      const blob = await kept(id);
      if (blob) await upload(id, blob);
    }),
  );
}
export async function clearKept() {
  const db = await database().catch(() => null);
  db?.transaction("blobs", "readwrite").objectStore("blobs").clear();
}

/** 主要颜色：按明暗、鲜艳、色相归到格子里，取占得最多的几格。 */
export function paletteOf(data: Uint8ClampedArray): Found[] {
  const cells = new Map<string, { n: number; r: number; g: number; b: number }>();
  let all = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const rgb = [data[i], data[i + 1], data[i + 2]];
    const c = lch(toHex(rgb));
    const key = c.C < 0.03 ? `g${Math.round(c.L * 5)}` : `${Math.round(c.L * 4)}:${Math.round(c.h / 30) % 12}:${c.C > 0.1 ? 1 : 0}`;
    const cell = cells.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    cell.n += 1;
    cell.r += rgb[0];
    cell.g += rgb[1];
    cell.b += rgb[2];
    cells.set(key, cell);
    all += 1;
  }
  return [...cells.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 7)
    .filter((cell) => cell.n / all > 0.015)
    .map(({ n, r, g, b }) => {
      const c = lch(toHex([r / n, g / n, b / n]));
      return [+c.L.toFixed(3), +c.C.toFixed(3), +c.h.toFixed(1), +(n / all).toFixed(3)];
    });
}
export function readPalette(image: CanvasImageSource): Found[] {
  const small = new OffscreenCanvas(64, 64);
  const pen = small.getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(image, 0, 0, 64, 64);
  return paletteOf(pen.getImageData(0, 0, 64, 64).data);
}

/** 把真文件登记成“磁盘”上的文件；不是图片的返回 null。 */
export async function putOnDisk(file: File, folder: string): Promise<DiskFile | null> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  const fit = Math.min(1, LONG / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * fit));
  const h = Math.max(1, Math.round(bitmap.height * fit));
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  const found = readPalette(canvas);
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  const id = `u${uid()}`;
  await savePicture(id, blob);
  const name = file.name || "图片.png";
  const path = `${folder}\\${name}`;
  const row: DiskFile = { path, name, blob: id, w, h, found, tags: [], uploaded: true };
  change((draft) => {
    draft.disk = [...draft.disk.filter((one) => one.path !== path), row];
  });
  return row;
}
