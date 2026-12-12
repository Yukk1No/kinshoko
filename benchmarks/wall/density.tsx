import { createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MasonryWall, type MasonryWallHandle, type WallCardAdapter, type WallItem } from "../../src/wall/core";

const WIDTH = 1180;
const HEIGHT = 680;
const GAP = 8;
const PAD = 12;
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const positions = [0.08, 0.26, 0.47, 0.68, 0.89];
const densities = [240, 250, 260, 270, 280, 290, 300, 310, 320, 330, 340, 350, 360, 370, 380, 390, 400, 410, 420];
const sizes = [
  [1200, 1800],
  [1600, 1000],
  [1024, 1024],
  [900, 1600],
  [1400, 1050],
  [2000, 850],
  [1200, 1500],
];

type Sample = { syncMs: number; frameMs: number; insetCalls: number; cardRenders: number };

function summarize(samples: Sample[]) {
  const percentile = (key: keyof Sample, fraction: number) =>
    samples.map((sample) => sample[key]).sort((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1];
  return {
    n: samples.length,
    syncP50Ms: percentile("syncMs", 0.5),
    syncP95Ms: percentile("syncMs", 0.95),
    frameP50Ms: percentile("frameMs", 0.5),
    frameP95Ms: percentile("frameMs", 0.95),
    insetCalls: samples.reduce((sum, sample) => sum + sample.insetCalls, 0),
    cardRenders: samples.reduce((sum, sample) => sum + sample.cardRenders, 0),
  };
}

async function measure(count: number) {
  let insetCalls = 0;
  let cardRenders = 0;
  const inset = (columnWidth: number) => {
    insetCalls++;
    return Math.round(columnWidth * 0.025);
  };
  const fixture: WallItem[] = Array.from({ length: count + 500 }, (_, i) => {
    const [width, height] = sizes[i % sizes.length];
    // A minority of cards have paper edges, like stacked image sets.
    return { id: `card-${i}`, width, height, inset: i % 20 === 0 ? inset : undefined };
  });
  let items = fixture.slice(0, count);
  const root = createRoot(document.getElementById("root")!);
  const ref = createRef<MasonryWallHandle>();
  let selected = new Set<string>();
  const adapter: WallCardAdapter<WallItem> = {
    renderCard: ({ box, item, itemProps, selected }) => {
      cardRenders++;
      return (
        <div
          key={item.id}
          {...itemProps}
          aria-selected={selected}
          style={{
            position: "absolute",
            left: box.x,
            top: box.y,
            width: box.w,
            height: box.h,
            background: selected ? "#746858" : "#565656",
          }}
        />
      );
    },
  };
  function render() {
    root.render(
      <MasonryWall
        ref={ref}
        className="wall"
        canvasClassName="canvas"
        items={items}
        gap={GAP}
        pad={PAD}
        density={240}
        cardAdapter={adapter}
        selection={{
          selected,
          onSelectionChange: (next) => {
            selected = next;
            render();
          },
          onActivate() {},
        }}
      />,
    );
  }
  flushSync(render);
  const wall = ref.current!.scroller()!;
  if (wall.clientWidth !== WIDTH || wall.clientHeight !== HEIGHT) throw new Error("Unexpected viewport geometry");

  async function sample(action: () => void): Promise<Sample> {
    await frame();
    const insetBefore = insetCalls;
    const rendersBefore = cardRenders;
    const start = performance.now();
    flushSync(action);
    const syncMs = performance.now() - start;
    await frame();
    await frame();
    return {
      syncMs,
      frameMs: performance.now() - start,
      insetCalls: insetCalls - insetBefore,
      cardRenders: cardRenders - rendersBefore,
    };
  }
  function preview(target: number) {
    ref.current!.previewDensity(target);
  }

  // Warm React, the box lookups and the rendering paths before sampling.
  for (const density of [250, 310, 240]) await sample(() => preview(density));
  const scroll = [];
  const selection = [];
  const append = [];
  const sameColumns: Sample[] = [];
  const changedColumns: Sample[] = [];
  const geometry = new Map<number, unknown>();
  for (const fraction of positions) {
    const top = Math.round((wall.scrollHeight - HEIGHT) * fraction);
    scroll.push(await sample(() => {
      wall.scrollTop = top;
    }));
    const card = [...wall.querySelectorAll<HTMLElement>("[data-wall-item]")].find((node) => {
      const top = node.getBoundingClientRect().top;
      return top >= 0 && top < HEIGHT;
    });
    if (!card) throw new Error("Scroll landed without a mounted card");
    selection.push(await sample(() => card.click()));
    if (!selected.has(card.dataset.wallItem!)) throw new Error("Click did not select the card");
    append.push(await sample(() => {
      items = fixture;
      render();
    }));
    await sample(() => {
      items = fixture.slice(0, count);
      render();
    });

    await sample(() => preview(densities[0]));
    for (const density of densities.slice(1)) {
      const columns = ref.current!.layout()!.columns;
      const measurement = await sample(() => preview(density));
      const next = ref.current!.layout()!;
      if (next.boxes.length !== count) throw new Error("Layout lost items");
      if (!geometry.has(density)) {
        geometry.set(density, {
          columns: next.columns,
          height: next.height,
          boxes: positions.map((fraction) => next.boxes[Math.floor(count * fraction)]),
        });
      }
      (next.columns === columns ? sameColumns : changedColumns).push(measurement);
    }
  }
  flushSync(() => root.unmount());
  return {
    count,
    geometry: [...geometry],
    scroll: summarize(scroll),
    selection: summarize(selection),
    append500: summarize(append),
    densitySameColumns: summarize(sameColumns),
    densityChangedColumns: summarize(changedColumns),
  };
}

async function run() {
  document.head.append(Object.assign(document.createElement("style"), {
    textContent: `body{margin:0} .wall{width:${WIDTH}px;height:${HEIGHT}px;overflow:auto;scrollbar-width:none;overflow-anchor:none} .canvas{position:relative}`,
  }));
  return {
    userAgent: navigator.userAgent,
    viewport: [WIDTH, HEIGHT],
    measurements: [await measure(10_000), await measure(50_000)],
  };
}

const result = await run().catch((error) => ({ error: String(error.stack ?? error) }));
await fetch("/result", { method: "POST", body: JSON.stringify(result) });
