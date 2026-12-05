import { createRef, Profiler } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { MasonryWall, visible, type MasonryWallHandle, type WallCardAdapter } from "../../src/wall/core";
import { layoutSections, masonry } from "../../src/wall/core/layout";
import type { WorkspaceCard } from "../../src/bindings/WorkspaceCard";

// Serve the JSON exported by wall_large_library as cards.json next to this page.
// The browser half uses the same card order, identities, dimensions and stacks.
const data: WorkspaceCard[] = await (await fetch("/cards.json")).json();
const root = createRoot(document.querySelector("#root")!);
const ref = createRef<MasonryWallHandle>();
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const samples: Record<string, number> = {};
const commits: number[] = [];
const canvas = document.createElement("canvas");
canvas.width = canvas.height = 192;
const brush = canvas.getContext("2d")!;
const urls = Array.from({ length: 64 }, (_, n) => {
  brush.fillStyle = `hsl(${n * 5} 70% 40%)`;
  brush.fillRect(0, 0, 192, 192);
  brush.fillStyle = "white";
  brush.fillText(String(n), 60, 80);
  return canvas.toDataURL("image/png");
});
const adapter: WallCardAdapter<WorkspaceCard> = {
  renderCard: ({ item, box, index, itemProps }) => (
    <img
      key={item.id}
      {...itemProps}
      alt=""
      src={urls[index % urls.length]}
      decoding="async"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    />
  ),
};
function render(items: WorkspaceCard[], tray?: { at: number; count: number; pad: number }) {
  flushSync(() =>
    root.render(
      <Profiler id="wall" onRender={(_id, _phase, duration) => commits.push(duration)}>
        <MasonryWall
          ref={ref}
          className="wall"
          items={items}
          cardAdapter={adapter}
          tray={tray && { ...tray, hostId: items[tray.at].id, onClose() {} }}
        />
      </Profiler>,
    ),
  );
}
async function measure(name: string, action: () => void) {
  const start = performance.now();
  action();
  samples[name.replace(/_ms$/, "_sync_ms")] = performance.now() - start;
  await frame();
  await frame();
  samples[name] = performance.now() - start;
}
function percentile(xs: number[], p: number) {
  return [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1];
}
// Drop the 43 MB JSON parse buffers from fixture setup before timing 500-card pages.
(window as Window & { gc: () => void }).gc();
await measure("first_500_to_second_frame_ms", () => render(data.slice(0, 500)));
await measure("append_500_to_second_frame_ms", () => render(data.slice(0, 1000)));
await measure("all_loaded_ms", () => render(data));
const el = ref.current!.scroller()!;
const intervals: number[] = [];
let blank = 0;
let probes = 0;
let prev = await frame();
for (let i = 0; i < 120; i++) {
  el.scrollTop += 420;
  const now = await frame();
  intervals.push(now - prev);
  prev = now;
  const layout = ref.current!.layout()!;
  const y = el.scrollTop + 350;
  // Sample the centre of a box the layout says intersects this scan line; exclude masonry gaps.
  for (const i of visible(layout, y, y + 1)) {
    const box = layout.boxes[i];
    if (y <= box.y || y >= box.y + box.h) continue;
    const hit = document.elementFromPoint(box.x + box.w / 2, 350);
    probes++;
    if (!(hit instanceof HTMLImageElement && hit.complete && hit.naturalWidth)) blank++;
  }
}
samples.frame_p50_ms = percentile(intervals, 0.5);
samples.frame_p95_ms = percentile(intervals, 0.95);
samples.frames_over_25ms = intervals.filter((ms) => ms > 25).length;
samples.blank_card_samples = blank;
samples.card_samples = probes;
samples.estimated_missed_refreshes = intervals.reduce(
  (sum, ms) => sum + Math.max(0, Math.round(ms / samples.frame_p50_ms) - 1),
  0,
);
await measure("resize_width_ms", () => {
  el.style.width = "950px";
});
await measure("resize_wider_ms", () => {
  el.style.width = "1250px";
});
await measure("resize_back_to_narrow_ms", () => {
  el.style.width = "950px";
});
await measure("resize_height_ms", () => {
  el.style.height = "650px";
});
await measure("filter_ms", () => render(data.filter((c) => c.sources.length > 1)));
await measure("reverse_order_ms", () => render([...data].reverse()));
render(data);
el.scrollTop = 0;
await frame();
await frame();
const at = data.findIndex((c) => c.set);
const pages = data[at].set!.pages;
const expanded = [...data.slice(0, at), ...pages, ...data.slice(at + 1)];
const tray = { at, count: pages.length, pad: 14 };
await measure("open_stack_ms", () => render(expanded, tray));
const repeatedTray = [];
for (let i = 0; i < 9; i++) {
  const start = performance.now();
  render(expanded, tray);
  repeatedTray.push(performance.now() - start);
}
samples.unchanged_tray_render_ms = percentile(repeatedTray, 0.5);
const geometryStart = performance.now();
for (let i = 0; i < 9; i++)
  ref.current!.scheduleReflow({
    delay: 0,
    duration: 160,
    easing: "linear",
    expiresIn: 500,
  });
samples.schedule_reflow_ms = (performance.now() - geometryStart) / 9;
samples.react_commit_render_p95_ms = percentile(commits, 0.95);
samples.js_heap_bytes = (performance as Performance & { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize;
const start = performance.now();
await Promise.all([...el.querySelectorAll("img")].map((img) => img.decode()));
samples.visible_decode_wait_ms = performance.now() - start;
const dims = data.map((c) => ({ w: c.width, h: c.height }));
const options = { width: 1250, target: 240, gap: 8, pad: 12, capRatio: null };
const geometry = masonry(dims, options);
const nextOptions = { ...options, width: 950 };
const resizeSamples = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  const resized = masonry(dims, nextOptions, null, geometry);
  if (resized.boxes.length !== dims.length) throw new Error("Missing boxes");
  resizeSamples.push(performance.now() - start);
}
samples.width_layout_only_ms = percentile(resizeSamples, 0.5);
const sections = [{ key: "wall", items: dims }];
let placed = layoutSections(sections, options);
placed = layoutSections(sections, nextOptions, placed.sections);
const returnStart = performance.now();
for (let i = 0; i < 64; i++) {
  placed = layoutSections(sections, nextOptions, placed.sections);
  placed = layoutSections(sections, options, placed.sections);
}
samples.return_width_layout_ms = (performance.now() - returnStart) / 128;
document.title = "wall benchmark complete";
document.body.append(Object.assign(document.createElement("pre"), { textContent: JSON.stringify(samples, null, 2) }));
