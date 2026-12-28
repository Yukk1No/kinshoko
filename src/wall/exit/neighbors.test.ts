import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { peelScale } from "./geometry";
import { NeighborPullManager, neighborEnvelope } from "./neighbors";
import type { NeighborCandidate } from "./types";

function parseTranslate(el: HTMLElement): { x: number; y: number } | null {
  const raw = el.style.getPropertyValue("translate").trim();
  if (!raw) return null;
  const parts = raw.split(/\s+/);
  const x = Number.parseFloat(parts[0] ?? "");
  const y = Number.parseFloat(parts[1] ?? "0");
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function makeCardWithBadges(id: string, left: number, top: number) {
  const card = document.createElement("div");
  card.className = "card";
  card.dataset.wallItem = id;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;

  const topBadge = document.createElement("button");
  topBadge.className = "card-count";
  topBadge.dataset.wallControl = id;
  topBadge.dataset.wallBadge = "top-start";

  const bottomBadge = document.createElement("button");
  bottomBadge.className = "card-sources";
  bottomBadge.dataset.wallControl = id;
  bottomBadge.dataset.wallBadge = "bottom-start";

  // 与界面同样的结构：角标在卡片后面那一层里，不直接是卡片的兄弟。
  const marks = document.createElement("div");
  marks.append(topBadge, bottomBadge);
  document.body.append(card, marks);
  return { card, topBadge, bottomBadge };
}

function mockAnimations(el: HTMLElement, list: () => Partial<Animation>[]) {
  el.getAnimations = () => list() as Animation[];
}

describe("NeighborPullManager 延迟 FLIP 补位与 translate 叠加（PR #1222）", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("单列首卡被删后，挂有 640ms 延迟 backwards FLIP 的第 2 卡与角标在撕起期拿到拉扯并弹性回弹，不改动 transform 且结束清零", () => {
    const { card, topBadge, bottomBadge } = makeCardWithBadges("c2", 40, 260);
    const candidate: NeighborCandidate = {
      id: "c2",
      el: card,
      cx: 40 + 120,
      cy: 260 + 100,
      prevLeft: card.style.left,
      prevTop: card.style.top,
    };

    const mgr = new NeighborPullManager();
    mgr.addBatch([{ id: "c1", x: 40, y: 20, width: 240, height: 200, startedAt: 1000 }], [candidate]);

    const scans = vi.spyOn(topBadge.parentElement!, "querySelectorAll");
    // 模拟 useWallReflow.ts：布局坐标立刻更新为首卡空位（20px），并挂上 640ms 延迟 backwards FLIP 动画。
    let flipAnimations: Partial<Animation>[] = [{ playState: "running", pending: true }];
    mockAnimations(card, () => flipAnimations);
    card.style.top = "20px";

    // 揭离期 t = 620ms 前（t = 600ms，接近峰值 6px * k）
    expect(mgr.step(1600)).toBe(true);
    mgr.step(1600);
    expect(scans).not.toHaveBeenCalled();
    const pulled = parseTranslate(card);
    expect(pulled).not.toBeNull();
    expect(pulled!.x).toBeCloseTo(0, 2);
    // 指向首卡上方（y < 0），且幅度精确匹配 6 * k / |d| * neighborEnvelope(600)
    const unit = Math.max(120, Math.hypot(240, 200) * 0.65);
    const dNorm = Math.max(1, 240 / unit);
    const expectedPeak = (-6 * peelScale(240, 200) * neighborEnvelope(600)) / dNorm;
    expect(pulled!.y).toBeCloseTo(expectedPeak, 1);
    // 不改动 style.transform（与 WAAPI transform FLIP 正交）
    expect(card.style.transform).toBe("");
    // 兄弟角标同步叠加相同 translate
    expect(topBadge.style.getPropertyValue("translate")).toBe(card.style.getPropertyValue("translate"));
    expect(bottomBadge.style.getPropertyValue("translate")).toBe(card.style.getPropertyValue("translate"));
    expect(topBadge.style.transform).toBe("");
    expect(bottomBadge.style.transform).toBe("");

    // 脱离后回弹期 t = 740ms（dt = 0.12s，cos(26 * 0.12) < 0，反向弹性过冲 y > 0）
    flipAnimations = [{ playState: "running", pending: false }];
    expect(mgr.step(1740)).toBe(true);
    const rebounded = parseTranslate(card);
    expect(rebounded).not.toBeNull();
    expect(rebounded!.y).toBeGreaterThan(0);
    expect(topBadge.style.getPropertyValue("translate")).toBe(card.style.getPropertyValue("translate"));
    expect(bottomBadge.style.getPropertyValue("translate")).toBe(card.style.getPropertyValue("translate"));

    // FLIP 在 1160ms 完成（getAnimations 变空）后，第 2 卡不应中途被误踢出，仍平滑完成尾段直至 1200ms 清零
    flipAnimations = [];
    expect(mgr.step(1000 + 1170)).toBe(true);
    expect(card.style.getPropertyValue("translate")).not.toBe("");

    // 1200ms 结束：卡片与兄弟角标彻底清零
    expect(mgr.step(1000 + 1200)).toBe(false);
    expect(mgr.size).toBe(0);
    expect(card.style.getPropertyValue("translate")).toBe("");
    expect(topBadge.style.getPropertyValue("translate")).toBe("");
    expect(bottomBadge.style.getPropertyValue("translate")).toBe("");
  });

  it("无动画硬重排（moved && !hasFlip）依然立即跳过且不写入 translate", () => {
    const { card, topBadge, bottomBadge } = makeCardWithBadges("c2", 40, 260);
    const mgr = new NeighborPullManager();
    mgr.addBatch(
      [{ id: "c1", x: 40, y: 20, width: 240, height: 200, startedAt: 1000 }],
      [{ id: "c2", el: card, cx: 160, cy: 360, prevLeft: "40px", prevTop: "260px" }],
    );

    mockAnimations(card, () => []);
    card.style.left = "320px";

    expect(mgr.step(1200)).toBe(false);
    expect(mgr.size).toBe(0);
    expect(card.style.getPropertyValue("translate")).toBe("");
    expect(topBadge.style.getPropertyValue("translate")).toBe("");
    expect(bottomBadge.style.getPropertyValue("translate")).toBe("");
  });

  it("连续快速删除叠加二次 FLIP 与 cancelPeels / clear 均彻底清理卡片与 [data-wall-badge] 角标的 translate", () => {
    const { card, topBadge, bottomBadge } = makeCardWithBadges("c3", 40, 500);
    let flipAnimations: Partial<Animation>[] = [{ playState: "running", pending: true }];
    mockAnimations(card, () => flipAnimations);

    const mgr = new NeighborPullManager();
    // 批次 1：删除 c2（在 c3 上方）
    mgr.addBatch(
      [{ id: "c2", x: 40, y: 260, width: 240, height: 200, startedAt: 1000 }],
      [{ id: "c3", el: card, cx: 160, cy: 600, prevLeft: "40px", prevTop: "500px" }],
    );
    card.style.top = "260px";
    expect(mgr.step(1200)).toBe(true);
    expect(card.style.getPropertyValue("translate")).not.toBe("");

    // 批次 2：200ms 后快速连删 c1，触发二次 FLIP，c3 再次移动到 20px
    mgr.addBatch(
      [{ id: "c1", x: 40, y: 20, width: 240, height: 200, startedAt: 1200 }],
      [{ id: "c3", el: card, cx: 160, cy: 360, prevLeft: card.style.left, prevTop: card.style.top }],
    );
    card.style.top = "20px";
    flipAnimations = [{ playState: "running", pending: true }];
    expect(mgr.step(1400)).toBe(true);
    expect(parseTranslate(card)).not.toBeNull();
    expect(topBadge.style.getPropertyValue("translate")).toBe(card.style.getPropertyValue("translate"));
    expect(bottomBadge.style.getPropertyValue("translate")).toBe(card.style.getPropertyValue("translate"));

    // 先撤销 c2：c1 影响仍在，继续追踪
    mgr.cancelPeels(new Set(["c2"]));
    expect(mgr.size).toBe(1);

    // 再撤销 c1：无剩余影响，卡片与所有 [data-wall-badge] 角标的 translate 彻底清零
    mgr.cancelPeels(new Set(["c1"]));
    expect(mgr.size).toBe(0);
    expect(card.style.getPropertyValue("translate")).toBe("");
    expect(topBadge.style.getPropertyValue("translate")).toBe("");
    expect(bottomBadge.style.getPropertyValue("translate")).toBe("");

    // 重新启动并验证 clear() 同样彻底清理卡片与角标
    mgr.addBatch(
      [{ id: "c4", x: 300, y: 20, width: 240, height: 200, startedAt: 2000 }],
      [{ id: "c3", el: card, cx: 160, cy: 120, prevLeft: card.style.left, prevTop: card.style.top }],
    );
    expect(mgr.step(2250)).toBe(true);
    expect(card.style.getPropertyValue("translate")).not.toBe("");
    expect(topBadge.style.getPropertyValue("translate")).not.toBe("");
    expect(bottomBadge.style.getPropertyValue("translate")).not.toBe("");

    mgr.clear();
    expect(mgr.size).toBe(0);
    expect(card.style.getPropertyValue("translate")).toBe("");
    expect(topBadge.style.getPropertyValue("translate")).toBe("");
    expect(bottomBadge.style.getPropertyValue("translate")).toBe("");
    expect(card.style.transform).toBe("");
  });
});

it("拉扯中角标换节点，旧节点立即清零，新节点跟随直到取消", () => {
  const { card, topBadge } = makeCardWithBadges("n", 0, 240);
  const manager = new NeighborPullManager();
  manager.addBatch(
    [{ id: "x", x: 0, y: 0, width: 200, height: 200, startedAt: 0 }],
    [{ id: "n", el: card, cx: 100, cy: 340, prevLeft: "0px", prevTop: "240px" }],
  );
  manager.step(120);
  const replacement = document.createElement("div");
  replacement.dataset.wallBadge = "top-start";
  topBadge.replaceWith(replacement);
  manager.step(180);
  expect(topBadge.style.translate).toBe("");
  expect(replacement.style.translate).toBe(card.style.translate);
  expect(replacement.style.translate).not.toBe("");
  manager.clear();
  expect(replacement.style.translate).toBe("");
  document.body.replaceChildren();
});
