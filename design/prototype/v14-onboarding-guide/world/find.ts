// 找图：文字对图名和标签，颜色对图里的几种主要颜色。正式的评分在核心里（crates/kinshoko-core/src/library/palette），
// 这里只求结果合理：张数、预告、图片墙都从同一个函数算。
import type { ColorFilter } from "../../../../src/bindings/ColorFilter";
import type { ConditionTree } from "../../../../src/bindings/ConditionTree";
import type { WorkspaceQuery } from "../../../../src/bindings/WorkspaceQuery";
import type { WorkspaceScope } from "../../../../src/bindings/WorkspaceScope";
import { toHex } from "../../../../src/colors/oklab";
import { type Reach, reachOf, stepOf } from "../../../../src/colors/reach";
import { type Found, type Picture, world } from "./store";

const LEAST = { vivid: 0.012, muted: 0.035, grey: 0.07 };
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
function within(r: Reach, [L, C, h]: Found) {
  if (r.band === "grey") return C < 0.03 && stepOf(L) >= r.from && stepOf(L) <= r.to;
  if (C < 0.03 || Math.abs(L - r.L) > r.dL * 1.5) return false;
  if (!r.both && (r.band === "muted" ? C >= 0.082 : C < 0.056)) return false;
  return apart(h, r.h) <= r.dh * 1.25;
}
function amount({ found }: Picture, r: Reach) {
  const sum = found.reduce((all, one) => (within(r, one) ? all + one[3] : all), 0);
  return sum >= LEAST[r.band] ? sum : 0;
}
export function byColor(pool: Picture[], { all, any, tolerance }: ColorFilter): Picture[] {
  const must = all.map((c) => reachOf(toHex(c), tolerance));
  const either = any.map((c) => reachOf(toHex(c), tolerance));
  return pool
    .flatMap((picture) => {
      const got = must.map((r) => amount(picture, r));
      if (got.some((v) => !v)) return [];
      const best = either.length ? Math.max(...either.map((r) => amount(picture, r))) : 1;
      return best ? [{ picture, score: Math.min(1, ...got.map(Math.sqrt)) * Math.sqrt(best) }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ picture }) => picture);
}
export function spread(pool: Picture[]) {
  const count = (least: number, fits: (one: Found) => boolean) =>
    pool.filter(({ found }) => found.reduce((sum, one) => (fits(one) ? sum + one[3] : sum), 0) >= least).length;
  return {
    hues: Array.from({ length: 90 }, (_, k) => count(0.08, ([, C, h]) => C >= 0.03 && apart(h, (337 + 4 * k) % 360) <= 10)),
    greys: Array.from({ length: 10 }, (_, s) => count(0.07, ([L, C]) => C < 0.03 && stepOf(L) === s)),
  };
}

export function folderTree(id: string): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const folder of world.folders)
      if (folder.parent && ids.has(folder.parent) && !ids.has(folder.id)) {
        ids.add(folder.id);
        grew = true;
      }
  }
  return ids;
}
export function inScope(scope: WorkspaceScope): Picture[] {
  const trash = scope.kind === "trash" || (scope.kind === "library" && scope.scope.kind === "trash");
  const pool = world.pictures.filter((one) => (one.deletedAt !== null) === trash);
  const shown = [...pool].sort((a, b) => b.addedAt - a.addedAt);
  if (scope.kind !== "library") return shown;
  const mine = shown.filter((one) => one.libraryId === scope.libraryId);
  const inner = scope.scope;
  if (inner.kind === "folder") return mine.filter((one) => one.folders.includes(inner.id));
  if (inner.kind === "folderTree") {
    const tree = folderTree(inner.id);
    return mine.filter((one) => one.folders.some((id) => tree.has(id)));
  }
  if (inner.kind === "unassigned") return mine.filter((one) => one.folders.length === 0);
  return mine;
}
const plain = (name: string) => name.replace(/\.\w+$/, "").toLowerCase();
export const saysText = (picture: Picture, text: string) => {
  const word = text.trim().toLowerCase();
  return plain(picture.name).includes(word) || (picture.tagged && picture.tags.some((tag) => tag.toLowerCase().includes(word)));
};
const meets = (picture: Picture, { conditions }: ConditionTree) =>
  conditions.every(
    ({ any, negate }) =>
      any.some((term) => {
        if (term.kind === "text") return saysText(picture, term.text);
        if (term.kind === "tag") return picture.tagged && picture.tags.includes(term.tag.name);
        if (term.kind === "folder") return picture.folders.includes(term.id);
        if (term.kind === "taggingUnfinished") return !picture.tagged;
        return false;
      }) !== negate,
  );
export const matching = (query: WorkspaceQuery) => inScope(query.scope).filter((one) => meets(one, query.conditions));
export function browse(query: WorkspaceQuery) {
  const pool = matching(query);
  return query.colors ? byColor(pool, query.colors) : pool;
}
