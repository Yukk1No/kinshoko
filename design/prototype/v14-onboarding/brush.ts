// 画布上的笔触揭开：用一支带鬃毛纹路的笔沿着笔画盖章，盖到哪里，下一个图层就露到哪里。
// 随机数固定种子，所以“画到一半”和“画完”两次打开看到的是同一笔。
export type Stroke = readonly (readonly [number, number])[];

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** 笔尖：一排深浅不一的鬃毛，横着走就留下一丝一丝的边。 */
function tip(size: number, seed: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const random = seeded(seed);
  for (let index = 0; index < 150; index++) {
    const across = (random() * 2 - 1) * 0.96;
    const along = (random() * 2 - 1) * 0.3;
    const edge = Math.abs(across);
    const radius = size * (0.014 + random() * 0.05 * (1 - edge * 0.6));
    context.globalAlpha = edge > 0.72 ? 0.25 + random() * 0.4 : 0.65 + random() * 0.35;
    context.beginPath();
    context.ellipse(size / 2 + along * size * 0.5, size / 2 + across * size * 0.47, radius * 1.8, radius, 0, 0, 7);
    context.fill();
  }
  return canvas;
}

export type Brushwork = { total: number; advance: (mask: CanvasRenderingContext2D, from: number, to: number) => void };

/** 把几笔排成一串盖章；`advance` 盖从第 from 个到第 to 个。坐标都是画布边长的比例。 */
export function brushwork(strokes: readonly Stroke[], radius: number, size: number, seed = 7): Brushwork {
  const random = seeded(seed);
  const diameter = radius * 2 * size;
  const nib = tip(Math.round(Math.min(360, diameter)), seed);
  const stamps: [x: number, y: number, angle: number, scale: number][] = [];
  for (const stroke of strokes) {
    for (let index = 1; index < stroke.length; index++) {
      const [x0, y0] = stroke[index - 1];
      const [x1, y1] = stroke[index];
      const length = Math.hypot(x1 - x0, y1 - y0);
      const angle = Math.atan2(y1 - y0, x1 - x0);
      const steps = Math.max(2, Math.ceil(length / 0.008));
      for (let step = 0; step < steps; step++) {
        const t = step / steps;
        const bow = Math.sin(t * Math.PI) * 0.018;
        stamps.push([
          x0 + (x1 - x0) * t - Math.sin(angle) * bow,
          y0 + (y1 - y0) * t + Math.cos(angle) * bow,
          angle + (random() - 0.5) * 0.05,
          0.94 + random() * 0.12,
        ]);
      }
    }
  }
  return {
    total: stamps.length,
    advance(mask, from, to) {
      for (let index = from; index < to; index++) {
        const [x, y, angle, scale] = stamps[index];
        mask.save();
        mask.translate(x * size, y * size);
        mask.rotate(angle);
        const edge = diameter * scale;
        mask.drawImage(nib, -edge / 2, -edge / 2, edge, edge);
        mask.restore();
      }
    },
  };
}

/** 铺满整张：斜着来回扫。 */
export function sweep(rows: number, tilt: number): Stroke[] {
  return Array.from({ length: rows }, (_, row) => {
    const y = (row + 0.5) / rows;
    const ends: [number, number][] = [
      [-0.12, y + tilt],
      [1.12, y - tilt],
    ];
    return row % 2 ? ends.reverse() : ends;
  });
}

/** 人物与猫：钉住参考后先细化这一块，花留到截图那一步。 */
export const FIGURE: Stroke[] = [
  [[0.2, 0.44], [0.22, 0.26], [0.32, 0.17], [0.42, 0.24], [0.42, 0.4]],
  [[0.28, 0.22], [0.32, 0.34], [0.34, 0.46]],
  [[0.2, 0.52], [0.3, 0.5], [0.42, 0.5], [0.52, 0.5]],
  [[0.2, 0.62], [0.32, 0.6], [0.48, 0.56], [0.66, 0.5]],
  [[0.24, 0.74], [0.36, 0.7], [0.5, 0.64], [0.64, 0.6], [0.76, 0.56]],
  [[0.36, 0.8], [0.5, 0.74], [0.62, 0.7], [0.74, 0.62]],
  [[0.4, 0.92], [0.54, 0.86], [0.68, 0.8], [0.8, 0.64], [0.92, 0.56]],
  [[0.5, 0.98], [0.64, 0.92], [0.76, 0.84], [0.86, 0.68]],
];

/** 画完以后的纸边：一笔笔从右往左扫，收笔处长短不一。给 CSS 当遮罩用。 */
export function roughEdge() {
  const size = 900;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const random = seeded(41);
  const rows = 34;
  const strokes: Stroke[] = Array.from({ length: rows }, (_, row) => {
    const y = (row + random()) / rows;
    // 大多停在差不多的地方，隔几笔有一笔拖得长。
    const end = 0.075 + random() * 0.05 - (random() > 0.72 ? 0.05 : 0) + Math.sin(row * 0.5) * 0.02;
    return [[1.1, y - 0.09], [end, y + 0.02 + random() * 0.03]];
  });
  const work = brushwork(strokes, 0.042, size, 23);
  work.advance(context, 0, work.total);
  // 笔缝只留在边上，画面里面是实的。
  const solid = context.createLinearGradient(size * 0.14, 0, size * 0.3, 0);
  solid.addColorStop(0, "transparent");
  solid.addColorStop(1, "#000");
  context.fillStyle = solid;
  context.fillRect(0, 0, size, size);
  return canvas.toDataURL();
}
