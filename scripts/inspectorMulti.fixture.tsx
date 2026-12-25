// 详情面板选中一张、一摞图集、几张和全选时的排版夹具：真实的 WorkspaceInspector，数据是合成的。
// 每种情形一块面板；高度由测试在页面里改（scripts/inspectorMulti.rendered.test.mjs）。
import "../src/test/i18nBundles";
import { type ComponentProps, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ImageDetail } from "../src/bindings/ImageDetail";
import type { TagLabel } from "../src/bindings/TagLabel";
import type { TagNamespace } from "../src/bindings/TagNamespace";
import { i18n } from "../src/i18n/instance";
import { work } from "../src/pixiv/PixivHome.fixtures";
import { WorkDetails } from "../src/pixiv/PixivInspectorDetails";
import type { Collecting } from "../src/pixiv/useCollect";
import { InspectorFrame } from "../src/shell/InspectorFrame";
import { fakeBackend } from "../src/test/backend";
import { TipProvider } from "../src/ui/Tip";
import { ToastProvider } from "../src/ui/Toast";
import { FrozenContext } from "../src/workspace/frozenConsumers";
import type { FrozenSelection } from "../src/workspace/frozenSelection";
import { WorkspaceInspector } from "../src/workspace/WorkspaceInspector";

const WIDTH = Number(new URLSearchParams(location.search).get("width") ?? 320);
const LIBRARY = "L";
const GENERAL = [
  "1个女孩",
  "中分刘海",
  "侧马尾",
  "光环",
  "兽耳",
  "兽耳绒毛",
  "在床上",
  "多色瞳",
  "头发遮住一只眼",
  "室内",
  "张嘴",
  "狐娘",
  "看向观众",
  "脸红",
  "超高分辨率",
  "透过头发可见眼睛",
  "金发",
  "长发",
  "额外的耳朵",
  "黄瞳",
];

const label = (id: string, namespace: TagNamespace, name: string): TagLabel => ({
  id,
  namespace,
  name,
  untranslated: name === "ブルアカ",
  hasExternal: !["ブルアカ", "こくと"].includes(name),
});
const PRIMARY = [
  label("artist", "artist", "こくと"),
  label("character", "character", "百合园圣娅"),
  label("work", "work", "蔚蓝档案"),
];
const general = (count: number) => [
  label("jp", "general", "ブルアカ"),
  ...Array.from({ length: count - 1 }, (_, i) => {
    const round = Math.floor(i / GENERAL.length);
    return label(`g${i}`, "general", GENERAL[i % GENERAL.length] + (round || ""));
  }),
];
const COMMON: Record<string, TagLabel[]> = {
  short: [...general(4), ...PRIMARY],
  long: [...general(27), ...PRIMARY],
  huge: [...general(120), ...PRIMARY],
  plain: general(12),
  named: PRIMARY,
  empty: [],
};

/** 面板的名字是“情形-内容”，例如 set-long。 */
const PANELS = [
  "single-long",
  ...Object.keys(COMMON).map((content) => `set-${content}`),
  ...Object.keys(COMMON).map((content) => `many-${content}`),
  "all-short",
];
const contentOf = (id: string) => COMMON[id.split("-")[1]];

const detailOf = (id: string): ImageDetail => ({
  id,
  originalName: "12345678_p0_master1200.png",
  width: 2480,
  height: 3508,
  folders: [{ id: "F1", name: "插画参考" }],
  note: { manual: null, sources: [] },
  deletedAt: null,
  collectedAt: Date.UTC(2026, 11, 20, 4),
  sourceLinks: ["https://example.com/a"],
  versions: { previous: null, newer: [] },
  taggingFailure: null,
  rating: { imageId: id, suggested: "general", manual: null, effective: "general" },
  pixivWorkId: null,
});

const calls = fakeBackend.typed({
  safe_mode: false,
  catalog_image_tags: ({ imageId }) => ({
    image: {
      imageId,
      tags: contentOf(imageId).map((tag) => ({
        tag,
        origins: [{ kind: "source" as const, source: "model:pixai", score: 0.95 }],
      })),
      rejected: [],
    },
    identities: [],
  }),
  image: ({ imageId }) => detailOf(imageId),
  image_set_tags: ({ setKey }) => contentOf(setKey),
  selection_overview: ({ imageIds }) => ({
    tags: [
      ...contentOf(imageIds[0]).map((tag) => ({ tag, count: imageIds.length, localIds: [tag.id, `${tag.id}-2`] })),
      ...(imageIds[0].includes("empty") ? [] : ["微笑", "站立", "百褶裙"]).map((name, i) => ({
        tag: label(`some${i}`, "general", name),
        count: i + 1,
        localIds: [`some${i}`],
      })),
    ],
    folders: [{ folderId: "F1", count: 2 }],
    ratings: [{ rating: "general", count: imageIds.length }],
  }),
  workspace_sidebar: {
    all: 9,
    trash: 0,
    folders: [{ id: "F1", parentId: null, name: "插画参考", count: 9, children: [] }],
  } as never,
});
(window as unknown as { calls: typeof calls }).calls = calls;

// 缩略图换成一块颜色，不去请求应用自己的协议；图的地址接在 # 后面。
const SWATCH = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160"><rect width="120" height="160" fill="#a9b8c9"/><circle cx="60" cy="62" r="34" fill="#efe3d3"/></svg>',
)}#`;
const internals = (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: () => string } }).__TAURI_INTERNALS__;
internals.convertFileSrc = () => SWATCH;

// 色卡要读像素、开后台线程，和这里量的无关：离屏的图不加载，色卡就不出现。
window.Image = function OffscreenImage() {
  return document.createElement("i");
} as unknown as typeof Image;

const noop = () => {};
const drag = { width: WIDTH, resizing: false, preview: noop };

function inspectorOf(panel: string): ComponentProps<typeof WorkspaceInspector>["inspector"] {
  const kind = panel.split("-")[0];
  const ids = kind === "many" ? [0, 1, 2, 3, 4, 5, 6].map((i) => `${panel}-${i}`) : [panel];
  const frozen = kind === "all" ? { count: 1240, revision: "r1", soleLibrary: LIBRARY } : undefined;
  return {
    frozen,
    selected: new Set(ids),
    selectionLibrary: LIBRARY,
    selectedCards: [],
    imageSet: kind === "set" ? { libraryId: LIBRARY, setKey: panel } : null,
    eligible: true,
    inspected: null,
    inspectorContent: true,
    panelIds: frozen ? [] : ids,
    across: null,
    keepShare: noop,
    inspectorOpen: true,
    inspectorElement: null,
    setInspectorElement: noop,
    drag,
    panelWidth: WIDTH,
    closeInspector: noop,
    openSources: noop,
    closeSources: noop,
    toggleInspector: noop,
  } as unknown as ComponentProps<typeof WorkspaceInspector>["inspector"];
}

function Panel({ panel }: { panel: string }) {
  return (
    <WorkspaceInspector
      inspector={inspectorOf(panel)}
      hidden={false}
      viewKey="v"
      folderJump={{ open: noop } as never}
      tagSearch={noop}
      wallActions={{} as never}
      onPickGroup={noop}
      floating={false}
      status={null}
      safe={false}
      reloadKey={0}
      vocabularyKey={0}
      clearCurrentSelection={noop}
      selectionIsCurrent={() => true}
      onError={(error) => console.error(error)}
      onInspectorWidth={noop}
      onRestoreFocus={noop}
      idle={{} as never}
    />
  );
}

/** 同一块面板接连换选择，和真的点图一样不重新挂载；测试用 `showPanel` 换。 */
function Switching() {
  const [panel, setPanel] = useState("many-huge");
  (window as unknown as { showPanel: typeof setPanel }).showPanel = setPanel;
  return (
    <div data-switching={panel} style={{ display: "flex", height: 1300 }}>
      <Panel panel={panel} />
    </div>
  );
}

// 订阅页的一件多页作品：只读标签和图集用同一个组件。
const PIXIV_WORK = work("42", { pageCount: 5, displayTags: GENERAL.slice(0, 8) });
const COLLECTING = {
  collected: new Map(),
  busy: new Set(),
  lookup: { unreadable: new Set() },
  collect: noop,
} as unknown as Collecting;

const params = new URLSearchParams(location.search);
void i18n.changeLanguage(params.get("lang") ?? "zh-CN");
document.documentElement.dataset.theme = params.get("theme") ?? "light";
document.documentElement.style.setProperty("--inspector-width", `${WIDTH}px`);

flushSync(() =>
  createRoot(document.getElementById("fixture")!).render(
    <ToastProvider>
      <TipProvider>
        <FrozenContext value={{} as FrozenSelection}>
          {PANELS.map((panel) => (
            <div key={panel} data-panel={panel} style={{ display: "flex", height: 1300 }}>
              <Panel panel={panel} />
            </div>
          ))}
          <Switching />
          <div data-panel="pixiv-short" style={{ display: "flex", height: 1300 }}>
            <InspectorFrame className="pw-inspector" open floating={false} drag={drag} onWidth={noop} onCollapse={noop}>
              <WorkDetails work={PIXIV_WORK} collecting={COLLECTING} />
            </InspectorFrame>
          </div>
        </FrozenContext>
      </TipProvider>
    </ToastProvider>,
  ),
);
