// 详情面板选中一张、一摞图集、几张和全选时的排版夹具：真实的 WorkspaceInspector，数据是合成的。
// 订阅页的各种情形在 inspectorPixiv.panels.tsx。
// 每种情形一块面板；高度由测试在页面里改（scripts/inspectorMulti.rendered.test.mjs）。
import "../src/test/i18nBundles";
import { type ComponentProps, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ImageDetail } from "../src/bindings/ImageDetail";
import type { TagLabel } from "../src/bindings/TagLabel";
import type { TagNamespace } from "../src/bindings/TagNamespace";
import { i18n } from "../src/i18n/instance";
import { Entry } from "../src/subscriptions/artistJump";
import { fakeBackend } from "../src/test/backend";
import { TipProvider } from "../src/ui/Tip";
import { ToastProvider } from "../src/ui/Toast";
import { FrozenContext } from "../src/workspace/frozenConsumers";
import type { FrozenSelection } from "../src/workspace/frozenSelection";
import { WorkspaceInspector } from "../src/workspace/WorkspaceInspector";
import { PixivPanels } from "./inspectorPixiv.panels";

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
const SAME_TAGS = [
  "オリジナル",
  "女の子",
  "創作",
  "猫耳",
  "制服",
  "夕焼け",
  "背景",
  "海辺で手を振る長い髪の女の子と灯台",
];
const sameTag = (id: string, namespace: TagNamespace, name: string): TagLabel => ({
  id,
  namespace,
  name,
  untranslated: false,
  hasExternal: true,
});
const COMMON: Record<string, TagLabel[]> = {
  short: [...general(4), ...PRIMARY],
  long: [...general(27), ...PRIMARY],
  huge: [...general(120), ...PRIMARY],
  plain: general(12),
  named: PRIMARY,
  empty: [],
  // 与订阅页 pixiv-one / pixiv-short 同一合成作品（同画师、同尺寸、同标签），供同作品三列对照。
  sameone: [sameTag("s-artist", "artist", "画师もち"), sameTag("s-skeb", "general", "skeb")],
  sameshort: [
    sameTag("s-artist2", "artist", "画师甲"),
    ...SAME_TAGS.map((name, i) => sameTag(`st-${i}`, "general", name)),
  ],
};

/** 面板的名字是“情形-内容”，例如 set-long。 */
const PANELS = [
  "single-long",
  "single-plain",
  "single-sameone",
  "single-sameshort",
  ...Object.keys(COMMON)
    .filter((content) => !content.startsWith("same"))
    .map((content) => `set-${content}`),
  ...Object.keys(COMMON)
    .filter((content) => !content.startsWith("same"))
    .map((content) => `many-${content}`),
  "all-short",
];
const contentOf = (id: string) => COMMON[id.split("-")[1]];

const detailOf = (id: string): ImageDetail => ({
  id,
  originalName: id.includes("sameone")
    ? "skeb_p0_master1200.png"
    : id.includes("sameshort")
      ? "雨上がりの帰り道_p0.png"
      : "12345678_p0_master1200.png",
  width: 2480,
  height: 3508,
  folders: [{ id: "F1", name: "插画参考" }],
  note: { manual: null, sources: [] },
  deletedAt: null,
  collectedAt: Date.UTC(2026, 11, 20, 4),
  sourceLinks: ["https://www.pixiv.net/artworks/42"],
  versions: { previous: null, newer: [] },
  taggingFailure: null,
  rating: { imageId: id, suggested: "general", manual: null, effective: "general" },
  // 同一件作品的两块带着 pixiv 来源，来源一行与订阅页逐项对照。
  pixivWorkId: id.startsWith("single-same") ? "42" : null,
});
/** 登录着 pixiv 的图库页：来源一行写“pixiv 作品”“画师页”，行尾是心形与浏览器。 */
const entry = {
  enabled: true,
  ownerUserId: "1",
  expired: false,
  safeMode: false,
  generation: 0,
  login: () => {},
  settings: () => {},
  open: () => {},
};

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

// 缩略图换成含五种真实绘画主色的 SVG，不请求应用协议；图库单图的一笔色卡也能真实取色加载。
const SWATCH = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160">' +
    '<rect width="120" height="160" fill="#2e4a44"/>' +
    '<rect y="0" width="52" height="160" fill="#527a68"/>' +
    '<rect x="52" y="0" width="34" height="160" fill="#c98862"/>' +
    '<rect x="86" y="0" width="20" height="160" fill="#d9c6a5"/>' +
    '<rect x="106" y="0" width="14" height="160" fill="#8f4a5c"/>' +
    "</svg>",
)}#`;
const internals = (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: () => string } }).__TAURI_INTERNALS__;
internals.convertFileSrc = () => SWATCH;

const noop = () => {};
const drag = { width: WIDTH, resizing: false, preview: noop };

function inspectorOf(panel: string): ComponentProps<typeof WorkspaceInspector>["inspector"] {
  const kind = panel.split("-")[0];
  const ids = kind === "many" ? [0, 1, 2, 3, 4, 5, 6].map((i) => `${panel}-${i}`) : [panel];
  const frozen = kind === "all" ? { count: 1240, revision: "r1", soleLibrary: LIBRARY } : undefined;
  const selectedCards =
    kind === "single"
      ? [
          {
            id: panel,
            libraryId: LIBRARY,
            imageId: panel,
            width: 2480,
            height: 3508,
            adult: false,
            sources: [
              {
                libraryId: LIBRARY,
                libraryName: "参考库",
                imageId: panel,
                unavailable: null,
                matches: true,
                deleted: false,
              },
            ],
          },
        ]
      : [];
  return {
    frozen,
    selected: new Set(ids),
    selectionLibrary: LIBRARY,
    selectedCards,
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

const params = new URLSearchParams(location.search);
const onlyParam = params.get("only");
const only = onlyParam ? new Set(onlyParam.split(",").filter(Boolean)) : undefined;
const panelsToRender = only ? PANELS.filter((panel) => only.has(panel)) : PANELS;
void i18n.changeLanguage(params.get("lang") ?? "zh-CN");
document.documentElement.dataset.theme = params.get("theme") ?? "light";
document.documentElement.style.setProperty("--inspector-width", `${WIDTH}px`);

flushSync(() =>
  createRoot(document.getElementById("fixture")!).render(
    <ToastProvider>
      <TipProvider>
        <FrozenContext value={{} as FrozenSelection}>
          <Entry value={entry}>
            {panelsToRender.map((panel) => (
              <div key={panel} data-panel={panel} style={{ display: "flex", height: 1300 }}>
                <Panel panel={panel} />
              </div>
            ))}
            {!only && <Switching />}
          </Entry>
          <PixivPanels drag={drag} only={only} />
        </FrozenContext>
      </TipProvider>
    </ToastProvider>,
  ),
);
