// 详情面板“放得下就不滚”的排版夹具：真实的 InspectorFrame、SelectionPanel 与标签收放，数据是合成的。
// 每种内容一块面板；高度由测试在页面里改（scripts/inspectorFit.rendered.test.mjs）。
import "../src/test/i18nBundles";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { i18n } from "../src/i18n/instance";
import type { ImageDetail } from "../src/bindings/ImageDetail";
import type { ImageTags } from "../src/bindings/ImageTags";
import { SelectionPanel } from "../src/library/SelectionPanel";
import { InspectorFrame } from "../src/shell/InspectorFrame";
import { fakeBackend } from "../src/test/backend";
import { TipProvider } from "../src/ui/Tip";
import { ToastProvider } from "../src/ui/Toast";

/** 高、中、低可信的标签各几个，备注几行。 */
const CONTENT: Record<string, { high: number; mid?: number; low?: number; note?: number }> = {
  high: { high: 40 },
  mixed: { high: 24, mid: 16, low: 16 },
  note: { high: 24, note: 6 },
};
const NAMES = ["蓝发", "逆光", "室内", "窗户", "单人", "长发", "看向画面", "微笑"];

const tagsOf = (id: string): ImageTags => {
  const { high, mid = 0, low = 0 } = CONTENT[id];
  return {
    imageId: id,
    tags: Array.from({ length: high + mid + low }, (_, i) => ({
      tag: {
        id: `t${i}`,
        namespace: "general",
        name: `${NAMES[i % NAMES.length]}${i}`,
        untranslated: false,
        hasExternal: true,
      },
      origins: [{ kind: "source", source: "model:pixai", score: i < high ? 0.95 : i < high + mid ? 0.6 : 0.2 }],
    })),
    rejected: [],
  };
};
const noteOf = (id: string) =>
  Array(CONTENT[id].note ?? 0)
    .fill("备注")
    .join("\n") || null;
const detailOf = (id: string): ImageDetail => ({
  id,
  originalName: "12345678_p0_master1200.png",
  width: 2480,
  height: 3508,
  folders: [],
  note: { manual: noteOf(id), sources: [] },
  deletedAt: null,
  collectedAt: Date.UTC(2026, 11, 20, 4),
  sourceLinks: ["https://example.com/a"],
  versions: { previous: null, newer: [] },
  taggingFailure: null,
  rating: { imageId: id, suggested: "general", manual: null, effective: "general" },
  pixivWorkId: null,
});

void i18n.changeLanguage("zh-CN");
fakeBackend.typed({
  catalog_image_tags: ({ imageId }) => ({ image: tagsOf(imageId), identities: [] }),
  image: ({ imageId }) => detailOf(imageId),
});

const noop = () => {};
const drag = { width: 320, resizing: false, preview: noop };
flushSync(() =>
  createRoot(document.getElementById("fixture")!).render(
    <ToastProvider>
      <TipProvider>
        {Object.keys(CONTENT).map((id) => (
          <div key={id} data-content={id} style={{ display: "flex", height: 1400 }}>
            <InspectorFrame open floating={false} drag={drag} width={320} onWidth={noop} onCollapse={noop}>
              <SelectionPanel libraryId="L" selected={new Set([id])} onClear={noop} reloadKey={0} onError={noop} />
            </InspectorFrame>
          </div>
        ))}
        {/* 不是单张详情的内容（没选图、多选、订阅页）共用外框：用一块带小数的固定高度代表。 */}
        <div data-content="plain" style={{ display: "flex", height: 1400 }}>
          <InspectorFrame open floating={false} drag={drag} width={320} onWidth={noop} onCollapse={noop}>
            <div style={{ flex: "none", height: 600.5 }} />
          </InspectorFrame>
        </div>
      </TipProvider>
    </ToastProvider>,
  ),
);
