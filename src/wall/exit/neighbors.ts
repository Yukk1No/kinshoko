import { motionFrame } from "../../ui/motion";
import { wallBadges } from "../core";
import { peelScale } from "./geometry";
import { NEIGHBOR_PULL_PX, PEEL_RELEASE_MS, PEEL_TOTAL_MS, type NeighborCandidate } from "./types";

const moving = (a: Animation) => a.playState === "running" || a.pending;
type Pull = { startedAt: number; x: number; y: number };
type Peel = Pull & { id: string; width: number; height: number };
type Neighbor = NeighborCandidate & { nodes: HTMLElement[]; pulls: Map<string, Pull> };

// Individual translate composes with the wall's delayed FLIP transform.
function translate(entry: Neighbor, value = "") {
  for (const node of entry.nodes) node.style.translate = value;
}

export function neighborEnvelope(ms: number) {
  if (ms <= 0 || ms >= PEEL_TOTAL_MS) return 0;
  const p = ms / PEEL_RELEASE_MS;
  const dt = (ms - PEEL_RELEASE_MS) / 1000;
  return p < 1 ? p * (1.6 - 0.6 * p) : Math.exp(-7 * dt) * Math.cos(26 * dt);
}

export class NeighborPullManager {
  private tracked = new Map<string, Neighbor>();
  private changed = false;
  private observer = new MutationObserver(() => (this.changed = true));
  get size() {
    return this.tracked.size;
  }
  private remove(entry: Neighbor) {
    translate(entry);
    this.tracked.delete(entry.id);
    if (!this.size) this.observer.disconnect();
  }
  addBatch(peels: readonly Peel[], candidates: readonly NeighborCandidate[]) {
    for (const { id, width, height, x, y, startedAt } of peels) {
      const unit = Math.max(120, Math.hypot(width, height) * 0.65);
      const strength = NEIGHBOR_PULL_PX * peelScale(width, height);
      for (const c of candidates) {
        const dx = x + width / 2 - c.cx;
        const dy = y + height / 2 - c.cy;
        const d = Math.hypot(dx, dy);
        if (d < 1 || d > unit * 3.5) continue;
        const scale = strength / (d * Math.max(1, d / unit));
        let entry = this.tracked.get(c.id);
        if (entry?.el !== c.el) {
          if (entry) translate(entry);
          entry = { ...c, nodes: [c.el, ...wallBadges(c.el)], pulls: entry?.pulls ?? new Map() };
          this.tracked.set(c.id, entry);
          if (c.el.parentElement) this.observer.observe(c.el.parentElement, { childList: true, subtree: true });
        } else Object.assign(entry, c);
        entry.pulls.set(id, { startedAt, x: dx * scale, y: dy * scale });
      }
    }
  }
  step(now: number) {
    const changed = this.observer.takeRecords().length || this.changed;
    this.changed = false;
    motionFrame(
      this.tracked,
      (entry) => {
        const { el, pulls } = entry;
        const { left, top } = el.style;
        const moved = left !== entry.prevLeft || top !== entry.prevTop;
        if (!el.isConnected || (moved && !el.getAnimations().some(moving))) pulls.clear();
        if (moved) Object.assign(entry, { prevLeft: left, prevTop: top });
      },
      (entry) => {
        let tx = 0;
        let ty = 0;
        for (const [id, pull] of entry.pulls) {
          const elapsed = now - pull.startedAt;
          if (elapsed >= PEEL_TOTAL_MS) entry.pulls.delete(id);
          const amount = neighborEnvelope(elapsed);
          tx += pull.x * amount;
          ty += pull.y * amount;
        }
        if (!entry.pulls.size) return this.remove(entry);
        if (changed) {
          translate(entry);
          entry.nodes = [entry.el, ...wallBadges(entry.el)];
        }
        const cap = Math.max(1, Math.hypot(tx, ty) / (NEIGHBOR_PULL_PX * 1.8));
        translate(entry, `${(tx / cap).toFixed(2)}px ${(ty / cap).toFixed(2)}px`);
      },
    );
    return this.size > 0;
  }
  cancelPeels(ids?: ReadonlySet<string>) {
    for (const entry of this.tracked.values()) {
      for (const id of entry.pulls.keys()) if (!ids || ids.has(id)) entry.pulls.delete(id);
      if (!entry.pulls.size) this.remove(entry);
    }
  }
  clear = () => this.cancelPeels();
}
