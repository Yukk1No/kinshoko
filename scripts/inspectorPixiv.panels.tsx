// 订阅作品的详情面板夹具：真实的 WorkDetails、PageDetails、ManyDetails，数据是合成的。
// 名字是“pixiv-情形”，和图库的几种面板一起挂在 inspectorMulti.fixture.tsx 里量。
import { type ReactNode, useState } from "react";
import type { PixivWork } from "../src/bindings/PixivWork";
import { OpenCollectedContext } from "../src/pixiv/openCollected";
import { work } from "../src/pixiv/PixivHome.fixtures";
import { ManyDetails, PageDetails, WorkDetails } from "../src/pixiv/PixivInspectorDetails";
import type { Collecting } from "../src/pixiv/useCollect";
import { type Feedback, FeedbackContext } from "../src/pixiv/useFeedback";
import type { WorkReceipt } from "../src/pixiv/workState";
import { type InspectorDrag, InspectorFrame } from "../src/shell/InspectorFrame";

const TAGS = [
  "オリジナル",
  "女の子",
  "創作",
  "猫耳",
  "制服",
  "夕焼け",
  "背景",
  "海辺で手を振る長い髪の女の子と灯台",
  "透明水彩",
  "ふともも",
];
const many = (count: number) =>
  Array.from({ length: count }, (_, i) => TAGS[i % TAGS.length] + (Math.floor(i / TAGS.length) || ""));
const noop = () => {};

/** 每种情形用同一位画师；作品名、标签、页数各写各的。 */
const item = (tags: string[], extra: Partial<PixivWork> = {}) =>
  work("42", {
    title: "雨上がりの帰り道",
    artist: { userId: "9", name: "画师甲" },
    width: 2480,
    height: 3508,
    postedAt: Date.UTC(2026, 11, 18, 3),
    displayTags: tags,
    ...extra,
  });
const paged = (tags: string[], count: number, extra: Partial<PixivWork> = {}) => {
  const base = item(tags, extra);
  return {
    ...base,
    pageCount: count,
    pages: Array.from({ length: count }, (_, i) => ({
      ...base.pages[0],
      sourcePage: i,
      original: `https://i.pximg.net/img-original/${base.id}_p${i}.png`,
    })),
  };
};
const receipt = (pages: number[], count: number, extra: Partial<WorkReceipt> = {}): WorkReceipt => ({
  pages: new Set(pages),
  missing: Array.from({ length: count }, (_, i) => i).filter((page) => !pages.includes(page)),
  unverified: false,
  names: ["参考库"],
  removed: 0,
  ...extra,
});

type Case = {
  work: PixivWork;
  /** 选中托盘里的这几页。 */
  pages?: number[];
  receipt?: WorkReceipt;
  busy?: boolean;
  /** 正在写 pixiv 收藏；只有 `busy` 时是正在收图。 */
  writing?: boolean;
  expired?: boolean;
  unreadable?: boolean;
  /** 收图记录还没读到。 */
  reading?: boolean;
  followed?: boolean;
  /** 选了几件。 */
  works?: number;
};

const CASES: Record<string, Case> = {
  one: { work: item(["skeb"], { title: "skeb", artist: { userId: "9", name: "画师もち" } }) },
  short: { work: paged(many(8), 5) },
  long: { work: item(many(30)) },
  huge: { work: item(many(120)) },
  none: { work: item([]) },
  oneheld: {
    work: item(["skeb"], { title: "skeb", artist: { userId: "9", name: "画师もち" } }),
    receipt: receipt([0], 1),
  },
  explicit: { work: item(many(8), { explicit: true }) },
  reading: { work: item(many(8)), reading: true },
  liked: { work: item(many(8), { bookmarked: true }), followed: true },
  partial: { work: paged(many(8), 5), receipt: receipt([0, 2], 5) },
  collected: { work: item(many(8)), receipt: receipt([0], 1) },
  held: { work: item(many(8), { bookmarked: true }), receipt: receipt([0], 1) },
  old: { work: paged(many(8), 5), receipt: receipt([], 5, { missing: [], unverified: true }) },
  busy: { work: item(many(8)), busy: true, writing: true },
  collecting: { work: item(many(8)), busy: true },
  expired: { work: item(many(8)), expired: true },
  animation: { work: item(many(8), { kind: "animation" }) },
  unread: { work: item(many(8)), unreadable: true },
  page: { work: paged(many(8), 5), pages: [0], receipt: receipt([2], 5) },
  page2: { work: paged(many(8), 5), pages: [1], receipt: receipt([2], 5) },
  pages: { work: paged(many(8), 5), pages: [1, 2, 3], receipt: receipt([2], 5) },
  many: { work: item([]), works: 6 },
  name: {
    work: paged(many(3), 12, {
      title: "夏休みの終わりに灯台のある岬まで歩いた日の記録 そのいち",
      artist: { userId: "9", name: "とても長い名前の画師・夏コミ二日目東ホ42b" },
    }),
    receipt: receipt([0], 12, { names: ["参考库", "人体与动作参考", "2026 年收的背景"], removed: 2 }),
  },
};
export const PIXIV_PANELS = Object.keys(CASES).map((name) => `pixiv-${name}`);
const caseOf = (panel: string) => CASES[panel.slice("pixiv-".length)];

function Details({ panel }: { panel: string }) {
  const { work: one, pages, works, ...state } = caseOf(panel);
  const several = Array.from({ length: works ?? 0 }, (_, i) => ({ ...one, id: `4${i}` }));
  const collecting = {
    collected: new Map(state.receipt ? [[one.id, state.receipt]] : []),
    busy: new Set(state.busy ? [one.id] : []),
    batching: false,
    lookup: {
      resolved: new Set(state.unreadable || state.reading ? [] : [one, ...several].map(({ id }) => id)),
      unreadable: new Set(state.unreadable ? [one.id] : []),
    },
    collect: noop,
    collectMany: noop,
  } as unknown as Collecting;
  const feedback = {
    expired: state.expired ?? false,
    bookmarked: (w: PixivWork) => w.bookmarked,
    bookmarkPending: () => state.writing ?? false,
    followed: () => state.followed ?? false,
    followPending: () => state.expired ?? false,
    setFollow: noop,
    unbookmark: noop,
  } as unknown as Feedback;
  return (
    <FeedbackContext value={feedback}>
      <OpenCollectedContext value={noop}>
        {works ? (
          <ManyDetails works={several} collecting={collecting} />
        ) : pages ? (
          <PageDetails work={one} pages={pages} collecting={collecting} onArtist={noop} />
        ) : (
          <WorkDetails work={one} collecting={collecting} onArtist={noop} />
        )}
      </OpenCollectedContext>
    </FeedbackContext>
  );
}

function Frame({ drag, children }: { drag: InspectorDrag; children: ReactNode }) {
  return (
    <InspectorFrame className="pw-inspector" open floating={false} drag={drag} onWidth={noop} onCollapse={noop}>
      {children}
    </InspectorFrame>
  );
}

/** 同一件作品在面板里换状态（收好了、收藏了），不重新挂载；测试用 `showWork` 换。 */
function Changing({ drag }: { drag: InspectorDrag }) {
  const [panel, setPanel] = useState("pixiv-busy");
  (window as unknown as { showWork: typeof setPanel }).showWork = setPanel;
  return (
    <div data-changing={panel} style={{ display: "flex", height: 1300 }}>
      <Frame drag={drag}>
        <Details panel={panel} />
      </Frame>
    </div>
  );
}

export function PixivPanels({ drag, only }: { drag: InspectorDrag; only?: Set<string> }) {
  const panels = only ? PIXIV_PANELS.filter((panel) => only.has(panel)) : PIXIV_PANELS;
  return (
    <>
      {panels.map((panel) => (
        <div key={panel} data-panel={panel} style={{ display: "flex", height: 1300 }}>
          <Frame drag={drag}>
            <Details panel={panel} />
          </Frame>
        </div>
      ))}
      {!only && <Changing drag={drag} />}
    </>
  );
}
