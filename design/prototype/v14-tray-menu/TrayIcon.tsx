import { useEffect, useRef } from "react";

// 3×5 点阵数字与画法照 src-tauri/src/subscription/badge.rs，图标是正式的 src-tauri/icons/32x32.png。图标本身不在这次改动里。
const GLYPH: Record<string, number[]> = {
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1],
  5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 1, 1, 1], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7], "+": [0, 2, 7, 2, 0],
};

export function TrayIcon({ news }: { news: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      const c = canvas.current?.getContext("2d");
      if (!c) return;
      c.clearRect(0, 0, 32, 32);
      c.drawImage(image, 0, 0);
      if (!news) return;
      const r = 9.6;
      const [cx, cy] = [32 - r, r];
      c.fillStyle = "#c83a2e";
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 32; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) c.fillRect(x, y, 1, 1);
      const text = news > 9 ? "9+" : String(news);
      const k = Math.max(1, Math.floor((r * 1.1) / 5));
      const width = text.length * 3 * k + (text.length - 1) * k;
      const [x0, y0] = [Math.trunc(cx) - Math.trunc(width / 2), Math.trunc(cy) - Math.trunc((5 * k) / 2)];
      c.fillStyle = "#fff";
      [...text].forEach((ch, n) =>
        GLYPH[ch].forEach((bits, row) => {
          for (let col = 0; col < 3; col++) if (bits & (4 >> col)) c.fillRect(x0 + n * 4 * k + col * k, y0 + row * k, k, k);
        }),
      );
    };
    image.src = new URL("./art/tray-32.png", import.meta.url).href;
  }, [news]);
  return <canvas ref={canvas} width={32} height={32} className="tray-icon" />;
}
