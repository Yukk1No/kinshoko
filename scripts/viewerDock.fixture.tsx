// 页面按语言与窗口取文案（src/i18n/bundles.ts）；单独打包的夹具同测试一样先装进全部文案，按钮按真实文字排版。
import "../src/test/i18nBundles";
import { useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ViewerShell } from "../src/viewer/ViewerShell";
import { viewerDockItems } from "../src/viewer/ViewerParts";
import { useViewerGeometry } from "../src/viewer/useViewerGeometry";
import type { ViewerStage } from "../src/viewer/useViewerStage";
import { TipProvider } from "../src/ui/Tip";

function Fixture({ position }: { position: { index: number; total: number } | undefined }) {
  const stage = useRef<HTMLDivElement>(null);
  const geometry = useViewerGeometry(stage, {
    width: Number(fixture.dataset.w) * 1000,
    height: Number(fixture.dataset.h) * 1000,
  });
  // 只看 Dock 的排版：舞台不接手势，背景固定，不读设置。
  const viewerStage: ViewerStage = {
    ref: stage,
    geometry,
    stageProps: {} as ViewerStage["stageProps"],
    background: "mid",
    setBackground: () => {},
    hideImage: false,
  };
  return (
    <TipProvider>
      <ViewerShell
        stage={viewerStage}
        inspectorOpen={true}
        name={position ? "竖图.png" : "Reference"}
        position={position}
        onBack={() => {}}
        dock={{ label: "Viewer tools", items: viewerDockItems("mid", true), value: "fit", onSelect: () => {} }}
        menu={null}
      >
        <div id="reference" style={{ ...geometry.placed, position: "absolute" }} />
      </ViewerShell>
    </TipProvider>
  );
}

const box = (element: Element) => element.getBoundingClientRect().toJSON();
const fixture = document.getElementById("fixture")!;

const navigation = fixture.dataset.counter;
const position =
  navigation === "long" ? { index: 23455, total: 100000 } : navigation ? { index: 1, total: 3 } : undefined;
flushSync(() => createRoot(fixture).render(<Fixture position={position} />));

const stage = document.querySelector(".viewer-stage")!;
const toolbar = document.querySelector(".viewer-tools .k-dock")!;
const controls = [...toolbar.querySelectorAll(".k-dock-item")].map((button) => {
  const rect = box(button);
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const points = [
    [x, y],
    [rect.left + 2, y],
    [rect.right - 2, y],
    [x, rect.top + 2],
    [x, rect.bottom - 2],
  ];
  return {
    id: button.parentElement!.dataset.dockId,
    ...rect,
    reachable: points.every(([x, y]) => button.contains(document.elementFromPoint(x, y))),
  };
});
const result = {
  stage: box(stage),
  dock: box(toolbar),
  image: box(document.getElementById("reference")!),
  controls,
  bar: box(fixture.querySelector(".viewer-bar")!),
  buttons: [...fixture.querySelectorAll(".viewer-bar button")].map(box),
  counter: fixture.querySelector("[data-viewer-index]")?.textContent,
  navigation: fixture.querySelector(".viewer-navigation")?.getBoundingClientRect().toJSON(),
};
const send = (extra: object) => parent.postMessage({ ...result, ...extra }, "*");
const trigger = toolbar.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]');

if (navigation || !trigger) send({ menu: null });
else {
  trigger.focus();
  trigger.click();
  setTimeout(() => {
    const menu = document.querySelector('[role="menu"]');
    const background = menu?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
    const popup = menu ? box(menu) : null;
    if (!background) send({ menu: popup });
    else {
      background.click();
      setTimeout(() => {
        const submenu = [...document.querySelectorAll('[role="menu"]')].at(-1);
        send({
          menu: popup,
          background: submenu && submenu !== menu ? box(submenu) : null,
          grounds: submenu?.querySelectorAll('[role="menuitemradio"]').length,
        });
      }, 300);
    }
  }, 300);
}
