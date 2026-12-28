import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_GHOSTS, RELEASE, SEAL, SealFx, visibleTargets } from "./sealfx";

// 原型的封印／释放影子（#27）：时长与状态按 bd8aea44 的 sealfx.ts。
const rect = (x: number, y: number, w: number, h: number) => new DOMRect(x, y, w, h);
const BOOK = rect(8, 700, 40, 40);

let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  host.remove();
  vi.useRealTimers();
});

const ghosts = () => [...host.querySelectorAll<HTMLElement>(".fx-ghost")];
const blurOf = (g: HTMLElement) => Number(/blur\(([\d.]+)px\)/.exec(g.querySelector("img")!.style.filter)?.[1] ?? 0);

describe("封印影子", () => {
  it("开启：卡片原地在 SEAL.obscure 内模糊到无法辨认，再飞进书里消失", () => {
    const fx = new SealFx(host);
    fx.seal([{ id: "a", src: "a.png", rect: rect(300, 100, 200, 160) }], BOOK);
    // 调用当下就有影子，起点就在卡片原来的位置。
    expect(ghosts()).toHaveLength(1);
    expect(ghosts()[0].style.transform).toContain("translate(300px, 100px)");

    vi.advanceTimersByTime(SEAL.obscure);
    expect(blurOf(ghosts()[0])).toBeGreaterThan(13.5);
    expect(Number(ghosts()[0].querySelector<HTMLElement>(".fx-wash")!.style.opacity)).toBeGreaterThan(0.9);

    vi.advanceTimersByTime(SEAL.flyAt + SEAL.fly);
    expect(ghosts()).toHaveLength(0);
    expect(fx.active).toBe(false);
  });

  it("关闭：影子从书里出来，一路去掉模糊，落到卡片位置后报告落地", () => {
    const fx = new SealFx(host);
    const landed: string[] = [];
    fx.release([{ id: "a", src: "a.png", w: 200, h: 160, target: () => rect(300, 100, 200, 160) }], BOOK, (id) =>
      landed.push(id),
    );
    expect(fx.releasing).toBe(true);
    vi.advanceTimersByTime(16);
    expect(blurOf(ghosts()[0])).toBe(14);

    vi.advanceTimersByTime(RELEASE.flyAt + RELEASE.fly - 36);
    expect(landed).toEqual([]);
    vi.advanceTimersByTime(40);
    expect(landed).toEqual(["a"]);
    expect(ghosts()).toHaveLength(0);
  });

  it("释放途中又开启：还在飞的影子原地掉头飞回书里，不重新生成（原型 Q111）", () => {
    const fx = new SealFx(host);
    const landed: string[] = [];
    fx.release([{ id: "a", src: "a.png", w: 200, h: 160, target: () => rect(300, 100, 200, 160) }], BOOK, (id) =>
      landed.push(id),
    );
    vi.advanceTimersByTime(RELEASE.flyAt + 300);
    const ghost = ghosts()[0];
    fx.seal([{ id: "a", src: "a.png", rect: rect(300, 100, 200, 160) }], BOOK);
    expect(ghosts()).toEqual([ghost]);
    expect(fx.releasing).toBe(false);
    vi.advanceTimersByTime(SEAL.fly + 200);
    expect(ghosts()).toHaveLength(0);
    expect(landed).toEqual([]);
  });

  it("clear 让所有影子立刻走到终点（减少动态效果中途打开时用）", () => {
    const fx = new SealFx(host);
    const landed: string[] = [];
    fx.release([{ id: "a", src: "a.png", w: 200, h: 160, target: () => rect(300, 100, 200, 160) }], BOOK, (id) =>
      landed.push(id),
    );
    fx.clear();
    expect(ghosts()).toHaveLength(0);
    expect(landed).toEqual(["a"]);
  });

  it("每一帧先读完所有影子的落点，再统一写样式：不在影子之间来回强制重算样式", () => {
    const fx = new SealFx(host);
    let before: string[] | null = null;
    const writtenBeforeRead: boolean[] = [];
    const at = (id: string, x: number) => ({
      id,
      src: `${id}.png`,
      w: 100,
      h: 100,
      target: () => {
        if (before) writtenBeforeRead.push(ghosts().some((g, i) => g.style.transform !== before![i]));
        return rect(x, 100, 100, 100);
      },
    });
    fx.release([at("a", 300), at("b", 500), at("c", 700)], BOOK, () => {});
    vi.advanceTimersByTime(RELEASE.flyAt + 2 * RELEASE.stagger + 50);
    before = ghosts().map((g) => g.style.transform);
    vi.advanceTimersByTime(16);
    expect(writtenBeforeRead).toEqual([false, false, false]);
    expect(ghosts().map((g) => g.style.transform)).not.toEqual(before);
  });
});

it("释放的第一帧绘制前已遮蔽，等待起飞不重复写样式", () => {
  const fx = new SealFx(host);
  fx.release([{ id: "a", src: "a.png", w: 100, h: 100, target: () => BOOK }], BOOK, () => {});
  const [ghost] = ghosts();
  expect(blurOf(ghost)).toBe(14);
  expect(ghost.style.opacity).toBe("0");
  const writes = new MutationObserver(() => {});
  writes.observe(ghost, { subtree: true, attributes: true });
  vi.advanceTimersByTime(RELEASE.flyAt - 1);
  expect(writes.takeRecords()).toHaveLength(0);
  writes.disconnect();
  fx.clear();
});

it("重用可见目标索引，过滤后才量，整批替换只重建一次", () => {
  const wall = document.createElement("section");
  host.append(wall);
  wall.getBoundingClientRect = () => rect(0, 0, 900, 600);
  const measure = vi.fn(() => rect(10, 20, 40, 60));
  const ids = new Set<string>();
  function cards() {
    return Array.from({ length: 100 }, (_, i) => {
      const card = document.createElement("div");
      card.className = "card";
      card.dataset.id = `id"${i}`;
      if (i % 2) ids.add(card.dataset.id);
      card.getBoundingClientRect = measure;
      card.append(document.createElement("img"));
      return card;
    });
  }
  wall.append(...cards());
  const query = vi.spyOn(wall, "querySelectorAll");
  const targets = visibleTargets(wall, ".card", "id", "img", ids);
  expect(targets).toHaveLength(MAX_GHOSTS);
  expect(measure).toHaveBeenCalledTimes(MAX_GHOSTS);
  for (let frame = 0; frame < 10; frame++) for (const card of targets) card.target();
  expect(query).toHaveBeenCalledTimes(1);
  const replacements = cards();
  replacements[1].getBoundingClientRect = () => rect(100, 200, 20, 40);
  wall.replaceChildren(...replacements);
  expect(targets[0].target()?.left).toBe(100);
  for (const card of targets) card.target();
  expect(query).toHaveBeenCalledTimes(2);
  replacements[1].dataset.id = "different";
  expect(targets[0].target()).toBeNull();
});

it("落点消失后只淡出一次，清理动画不遗留下一帧", () => {
  const fx = new SealFx(host);
  const target = vi.fn(() => null);
  const land = vi.fn();
  fx.release([{ id: "a", src: "a.png", w: 100, h: 100, target }], BOOK, land);
  vi.advanceTimersByTime(RELEASE.flyAt + 160);
  expect(target).toHaveBeenCalledTimes(1);
  expect(land).toHaveBeenCalledExactlyOnceWith("a");
  fx.seal([{ id: "a", src: "a.png", rect: BOOK }], BOOK);
  fx.clear();
  expect(vi.getTimerCount()).toBe(0);
});

it("一批封印在一次 DOM 插入里提交，慢放与统计仍按整批报告", async () => {
  const fx = new SealFx(host);
  const report = vi.fn();
  fx.onReport = report;
  fx.slow = 2;
  const mutations = new MutationObserver(() => {});
  mutations.observe(host, { childList: true });
  fx.seal(
    Array.from({ length: MAX_GHOSTS + 5 }, (_, i) => ({ id: String(i), src: "x.png", rect: BOOK })),
    BOOK,
  );
  expect(ghosts()).toHaveLength(MAX_GHOSTS);
  expect(mutations.takeRecords()).toHaveLength(1);
  mutations.disconnect();
  vi.advanceTimersByTime(SEAL.obscure);
  expect(blurOf(ghosts()[0])).toBeLessThan(14);
  vi.advanceTimersByTime(4000);
  expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "seal", ghosts: MAX_GHOSTS }));
  expect(fx.active).toBe(false);
});

it("空封印没有帧开销，已有的释放仍能原地折返", () => {
  const fx = new SealFx(host);
  const frame = vi.spyOn(window, "requestAnimationFrame");
  fx.seal([], BOOK);
  expect(frame).not.toHaveBeenCalled();
  const land = vi.fn();
  fx.release([{ id: "a", src: "a.png", w: 100, h: 100, target: () => BOOK }], BOOK, land);
  vi.advanceTimersByTime(RELEASE.flyAt + 160);
  const [ghost] = ghosts();
  fx.seal([], BOOK);
  expect(ghosts()).toEqual([ghost]);
  vi.advanceTimersByTime(SEAL.fly + 200);
  expect(land).not.toHaveBeenCalled();
  expect(fx.active).toBe(false);
  frame.mockRestore();
});
