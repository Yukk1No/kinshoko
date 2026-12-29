// 从一张已经读完的图上取色：不整张搬进画布，只搬取色点周围的一小块。
import { clamp, toHex } from "./oklab";

/** 放大的一块横着几格；卡片里的一块是竖的，多几行，格子仍是方的。 */
export const CELLS = 11;
export const CELLS_TALL = 15;
/** 放大的一块每格画几个像素。 */
const CELL = 12;

/** 图上的一点，横竖各是 0 到 1。 */
export type Spot = { u: number; v: number };

let board: CanvasRenderingContext2D | null = null;
const small = () => {
  if (!board) {
    const canvas = document.createElement("canvas");
    canvas.width = CELLS;
    canvas.height = CELLS_TALL;
    board = canvas.getContext("2d", { willReadFrequently: true });
  }
  return board;
};

/** 3×3 的平均色：单个像素常是噪点。透明的像素不算，全透明时没有颜色。 */
export function averageOf(data: Uint8ClampedArray): string | null {
  const sum = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    weight += alpha;
    for (const k of [0, 1, 2]) sum[k] += data[i + k] * alpha;
  }
  return weight ? toHex(sum.map((v) => v / weight)) : null;
}

/** 取色点落在哪个像素。最外一圈往里让一格，3×3 总在图里。 */
export const pixelAt = ({ u, v }: Spot, width: number, height: number) => ({
  x: clamp(Math.floor(u * width), 1, Math.max(1, width - 2)),
  y: clamp(Math.floor(v * height), 1, Math.max(1, height - 2)),
});

/** 这一点的颜色。图读不了像素、这一点是透明的时都是 null。 */
export function colorUnder(image: HTMLImageElement, spot: Spot): string | null {
  const c = small();
  if (!c || !image.naturalWidth) return null;
  const { x, y } = pixelAt(spot, image.naturalWidth, image.naturalHeight);
  c.clearRect(0, 0, 3, 3);
  c.drawImage(image, x - 1, y - 1, 3, 3, 0, 0, 3, 3);
  try {
    return averageOf(c.getImageData(0, 0, 3, 3).data);
  } catch {
    // 忽略失败：图没有放行读像素时，这里就取不到颜色。
    return null;
  }
}

/** 把取色点周围放大画出来，正中一格就是取到的地方。 */
export function drawAround(canvas: HTMLCanvasElement, image: HTMLImageElement, spot: Spot, tall: boolean) {
  const rows = tall ? CELLS_TALL : CELLS;
  const { x, y } = pixelAt(spot, image.naturalWidth, image.naturalHeight);
  canvas.width = CELLS * CELL;
  canvas.height = rows * CELL;
  const c = canvas.getContext("2d");
  if (!c) return;
  c.imageSmoothingEnabled = false;
  c.drawImage(image, x - (CELLS - 1) / 2, y - (rows - 1) / 2, CELLS, rows, 0, 0, canvas.width, canvas.height);
}

export type Room = { width: number; height: number };

/**
 * 跟着取色点的小牌放在哪里。往画面外侧放，少挡中间的画；那边放不下就换一边，两边都放不下时放到上面或下面。
 * 停住的卡片（`held`）离得远一点，用一条细线连着。
 */
export function placeBeside(at: { x: number; y: number }, card: Room, stage: Room, held: boolean) {
  const away = held ? 34 : 22;
  const roomRight = at.x + away + card.width + 12 <= stage.width;
  const roomLeft = at.x - away - card.width >= 12;
  const right = roomRight && (at.x >= stage.width / 2 || !roomLeft);
  const left = right ? at.x + away : at.x - away - card.width;
  const beside = right || left >= 8;
  const most = Math.max(12, stage.height - card.height - 12);
  const top = beside
    ? clamp(at.y - (held ? 40 : card.height / 2), 12, most)
    : clamp(at.y + away + card.height + 12 <= stage.height ? at.y + away : at.y - away - card.height, 12, most);
  return {
    left: clamp(left, 8, Math.max(8, stage.width - card.width - 8)),
    top,
    line: held && beside ? { left: right ? at.x + 11 : at.x - away, width: away - 11 } : null,
  };
}
