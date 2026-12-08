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

function Fixture({ navigation }: { navigation: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const geometry = useViewerGeometry(stage, { width: 800, height: 800 });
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
        name="Reference"
        position={navigation ? { index: 23455, total: 100000 } : undefined}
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

function measureArrows() {
  const stage = box(fixture);
  return [...fixture.querySelectorAll<HTMLButtonElement>(".viewer-bar button")].slice(1, 3).map((button) => {
    const { left, right, top, bottom } = box(button);
    return {
      inside: left >= stage.left && right <= stage.right && top >= stage.top && bottom <= stage.bottom,
      clickable: !button.disabled && button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)),
    };
  });
}

function measureCounter() {
  const counter = document.querySelector(".viewer-index")!;
  const nodes = document.createTreeWalker(counter, NodeFilter.SHOW_TEXT);
  const numbers = [];
  while (nodes.nextNode()) {
    const node = nodes.currentNode;
    for (const match of (node.textContent ?? "").matchAll(/\d[\d,]*/g)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const fragments = [...range.getClientRects()];
      const bar = box(counter.closest(".viewer-bar")!);
      numbers.push({
        value: match[0],
        lines: new Set(fragments.map(({ top }) => top)).size,
        inside: fragments.every(
          ({ left, right, top, bottom }) =>
            left >= bar.left && right <= bar.right && top >= bar.top && bottom <= bar.bottom,
        ),
      });
    }
  }
  return numbers;
}

const navigation = fixture.matches(".app-main");
flushSync(() => createRoot(fixture).render(<Fixture navigation={navigation} />));

const stage = document.querySelector(".viewer-stage")!;
const toolbar = document.querySelector(".viewer-dock .k-dock")!;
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
  arrows: navigation ? measureArrows() : null,
  counter: navigation ? measureCounter() : null,
};
const send = (extra: object) => parent.postMessage({ ...result, ...extra }, "*");
const trigger = toolbar.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]');

if (!trigger) send({ menu: null });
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
