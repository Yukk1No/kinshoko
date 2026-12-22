// 底部浮动件与查看器 Dock 提示的排版夹具：真实的 MasonryWall、WallFloats、罗盘外的 DensityIsland、ViewerShell，卡片是合成色块。
// 由网址参数选场景：?view=library|pixiv|viewer|signed-out，&count=、&lang=、&pages=1（滚到底附近时再接一页）。
import "../src/test/i18nBundles";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { i18n } from "../src/i18n/instance";
import { SubscriptionsEmpty } from "../src/subscriptions/SubscriptionsEmpty";
import { TipProvider } from "../src/ui/Tip";
import { ToastProvider } from "../src/ui/Toast";
import { ViewerShell } from "../src/viewer/ViewerShell";
import { viewerDockItems } from "../src/viewer/ViewerParts";
import { useViewerGeometry } from "../src/viewer/useViewerGeometry";
import type { ViewerStage } from "../src/viewer/useViewerStage";
import { fakeBackend } from "../src/test/backend";
import { DensityIsland } from "../src/wall/DensityIsland";
import { WallFloats } from "../src/wall/WallFloats";
import { MasonryWall, type WallCardAdapter } from "../src/wall/core";

type Item = { id: string; width: number; height: number };

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "library";
const count = Number(params.get("count") ?? 9);
void i18n.changeLanguage(params.get("lang") ?? "zh-CN");

if (view === "library") {
  const folders = Array.from({ length: 40 }, (_, i) => ({
    id: String(i),
    name: `Folder ${i}`,
    count: 0,
    children: [],
  }));
  fakeBackend.typed({ workspace_sidebar: { all: count, trash: 0, folders } });
}

const make = (from: number, n: number): Item[] =>
  Array.from({ length: n }, (_, i) => ({ id: `ref-${from + i}`, width: 400, height: 300 + ((from + i) % 3) * 100 }));

const card: WallCardAdapter<Item> = {
  version: null,
  renderCard: ({ item, box, selected, itemProps }) => (
    <div
      {...itemProps}
      key={item.id}
      className="card"
      data-id={item.id}
      role="option"
      aria-selected={selected}
      style={{
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        background: `hsl(${(Number(item.id.slice(4)) * 47) % 360} 45% 55%)`,
      }}
    />
  ),
};

function Wall({ pixiv }: { pixiv: boolean }) {
  const [items, setItems] = useState(() => make(0, count));
  const [density, setDensity] = useState(256);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set([`ref-${count - 1}`]));
  const paged = useRef(params.get("pages") !== "1");
  const wall = (
    <MasonryWall
      items={items}
      cardAdapter={card}
      density={density}
      onDensityCommit={setDensity}
      zoomable={!pixiv}
      smoothWheel={!pixiv}
      hasMore={!paged.current}
      onNearEnd={() => {
        if (paged.current) return;
        paged.current = true;
        setItems((current) => [...current, ...make(current.length, 6)]);
      }}
      selection={{ selected, onSelectionChange: setSelected }}
      className={pixiv ? "pw-wall" : "wall"}
      scrollAreaClassName={pixiv ? "pw-wall-area" : "wall-area"}
      canvasClassName={pixiv ? "pw-canvas" : "wall-canvas"}
      role="listbox"
      ariaLabel="wall"
      empty={count ? undefined : <div style={{ height: "100%" }}>empty</div>}
    />
  );
  const island = { value: density, onPreview: () => {}, onCommit: setDensity };
  if (pixiv)
    return (
      <div className="pw-page" style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column" }}>
        <div className="pw-frame">{wall}</div>
        <div className="pw-density" data-tier="knob">
          <DensityIsland {...island} collapsed />
        </div>
      </div>
    );
  return (
    <div className="wall-host" style={{ height: "100%" }}>
      {wall}
      <WallFloats
        tagging={() => null}
        density={island}
        bar={
          selected.size > 1
            ? {
                libraryId: "library",
                scope: { kind: "all" },
                ids: [...selected],
                onClear: () => setSelected(new Set()),
                reloadKey: 0,
                onError: () => {},
              }
            : null
        }
      />
    </div>
  );
}

function Viewer() {
  const stage = useRef<HTMLDivElement>(null);
  const geometry = useViewerGeometry(stage, { width: 800, height: 800 });
  const viewerStage: ViewerStage = {
    ref: stage,
    geometry,
    stageProps: {} as ViewerStage["stageProps"],
    background: "mid",
    setBackground: () => {},
    hideImage: false,
  };
  return (
    <ViewerShell
      stage={viewerStage}
      name="Reference"
      position={undefined}
      onBack={() => {}}
      dock={{ label: "Viewer tools", items: viewerDockItems("mid", true), value: "fit", onSelect: () => {} }}
      menu={null}
    >
      <div style={{ ...geometry.placed, position: "absolute", background: "hsl(210 40% 55%)" }} />
    </ViewerShell>
  );
}

function Page() {
  if (view === "viewer") return <Viewer />;
  if (view === "signed-out") {
    const noop = () => {};
    return (
      <main className="app-main pw-main">
        <SubscriptionsEmpty
          signingIn={params.has("waiting")}
          actions={{ signIn: noop, signOut: noop, cancel: noop }}
          setFirstRun={noop}
        />
      </main>
    );
  }
  return <Wall pixiv={view === "pixiv"} />;
}

flushSync(() =>
  createRoot(document.getElementById("fixture")!).render(
    <ToastProvider>
      <TipProvider>
        <Page />
      </TipProvider>
    </ToastProvider>,
  ),
);
