// 左栏文件夹拖动排顺序（#636）里不碰界面的部分：指针停在哪里算放到哪里、Alt + 方向键挪到哪里、挪完读给读屏用户的位置。
import type { FolderNode } from "../bindings/FolderNode";

/** 移动文件夹时放到新位置的最后。 */
export const LAST = 2 ** 31;

/**
 * 拖动时看得见的一行文件夹：深度从 0 起，top 与 height 是屏幕上的位置（按“拿起的那一支已经合上”算）。
 * smart 是智能文件夹：同一层里普通文件夹在前、智能文件夹在后，智能文件夹下面只有智能文件夹（#1184）。
 */
export type DragRow = {
  id: string;
  depth: number;
  parent: string | null;
  top: number;
  height: number;
  smart?: boolean;
};

/** 拿着的这一行能不能放进 target：智能文件夹哪里都能进，普通文件夹不进智能文件夹。 */
export const canDropInto = (held: Pick<DragRow, "smart">, target: Pick<DragRow, "smart">) =>
  Boolean(held.smart) || !target.smart;

/** 放到哪里：两行之间的一道缝（排到某一层的第几个），或者放进某个文件夹（排在最后）。 */
export type DropAim =
  | { kind: "gap"; gap: number; depth: number; parent: string | null; position: number }
  | { kind: "into"; row: number };

/** 一行的中段（高度的 25%–75%）停一会儿算放进去；上下两段算这一行上面或下面的缝。 */
export const INTO_BAND = [0.25, 0.75] as const;

/** 指针在第几行、在这一行的什么高度（0–1）。在所有行上下留一点余地，再往外就不算落点。 */
export function rowAt(rows: DragRow[], y: number): { row: number; part: number } | null {
  if (rows.length === 0) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (y < first.top - 24 || y > last.top + last.height + 36) return null;
  let row = rows.findIndex((r) => y < r.top + r.height);
  if (row < 0) row = rows.length - 1;
  return { row, part: Math.min(1, Math.max(0, (y - rows[row].top) / rows[row].height)) };
}

/**
 * 第 gap 道缝（rows[gap - 1] 与 rows[gap] 之间）放在哪一层。同一道缝可以属于几层（一组的末尾，或者外面一层）：
 * 默认留在拿起时的那一层 `home`，往左带一层就到外面一层（`shift` 是往右带了几层，负数是往左）。
 * 拿着的是 `smart`（智能文件夹）还是普通文件夹，决定哪几层能放：普通文件夹只排在同层的智能文件夹前面、不进智能文件夹下面，
 * 智能文件夹只排在同层的普通文件夹后面；默认那一层放不了就换最近的一层，都放不了为 null。位置只数同类。
 */
export function gapAim(rows: DragRow[], gap: number, home: number, shift: number, smart = false): DropAim | null {
  const next = gap < rows.length ? rows[gap].depth : 0;
  const before = gap > 0 ? rows[gap - 1].depth : 0;
  const top = Math.max(next, before);
  const want = Math.max(next, Math.min(top, home + shift));
  const depths = Array.from({ length: top - next + 1 }, (_, i) => next + i).sort(
    (a, b) => Math.abs(a - want) - Math.abs(b - want) || b - a,
  );
  for (const depth of depths) {
    let parent: DragRow | null = null;
    for (let index = gap - 1; depth > 0 && index >= 0; index--)
      if (rows[index].depth === depth - 1) {
        parent = rows[index];
        break;
      }
    if (parent && !canDropInto({ smart }, parent)) continue;
    const parentId = parent?.id ?? null;
    const sameLevel = (row: DragRow) => row.parent === parentId && row.depth === depth;
    const earlier = rows.slice(0, gap).filter(sameLevel);
    const later = rows.slice(gap).filter(sameLevel);
    if (smart ? later.some((row) => !row.smart) : earlier.some((row) => row.smart)) continue;
    const position = earlier.filter((row) => Boolean(row.smart) === smart).length;
    return { kind: "gap", gap, depth, parent: parentId, position };
  }
  return null;
}

/** 两个落点是不是同一个（线不用挪）。 */
export function sameAim(a: DropAim | null, b: DropAim | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === "gap" && b.kind === "gap") return a.gap === b.gap && a.depth === b.depth;
  if (a.kind === "into" && b.kind === "into") return a.row === b.row;
  return false;
}

/** 文件夹在树里的父文件夹（null 为最外面一层）、同级的各个文件夹。找不到为 undefined。 */
export function locate(
  nodes: FolderNode[],
  id: string,
  parent: FolderNode | null = null,
): { parent: FolderNode | null; siblings: FolderNode[] } | undefined {
  for (const node of nodes) {
    if (node.id === id) return { parent, siblings: nodes };
    const found = locate(node.children, id, node);
    if (found) return found;
  }
  return undefined;
}

export type FolderMove = { parent: string | null; position: number };

/**
 * 键盘挪文件夹：Alt + ↑ ↓ 在同级里挪一格，Alt + → 放进上一个文件夹（排在最后），Alt + ← 移到外面一层（排在原来那个父文件夹后面）。
 * 挪不动（已经在最上、最下、最外面，或前面没有文件夹）时为 null。
 */
export function keyMove(nodes: FolderNode[], id: string, key: string): FolderMove | null {
  const at = locate(nodes, id);
  if (!at) return null;
  const index = at.siblings.findIndex((node) => node.id === id);
  const parent = at.parent?.id ?? null;
  switch (key) {
    case "ArrowUp":
      return index > 0 ? { parent, position: index - 1 } : null;
    case "ArrowDown":
      return index < at.siblings.length - 1 ? { parent, position: index + 1 } : null;
    case "ArrowRight":
      return index > 0 ? { parent: at.siblings[index - 1].id, position: LAST } : null;
    case "ArrowLeft": {
      if (!at.parent) return null;
      const outer = locate(nodes, at.parent.id);
      if (!outer) return null;
      return { parent: outer.parent?.id ?? null, position: outer.siblings.indexOf(at.parent) + 1 };
    }
    default:
      return null;
  }
}

/**
 * 挪完以后它在新的一层里是第几个（从 1 起），与后端 `move_folder` 的算法一致：先从原来的位置拿走，再插进去。
 * `same` 挑出与它同类的（智能文件夹只和智能文件夹排）。
 */
export function placeAfter(
  nodes: FolderNode[],
  id: string,
  move: FolderMove,
  same: (node: FolderNode) => boolean = () => true,
): number {
  const inside =
    move.parent === null ? nodes : locate(nodes, move.parent)?.siblings.find((n) => n.id === move.parent)?.children;
  const others = (inside ?? []).filter((node) => node.id !== id && same(node)).length;
  return Math.min(move.position, others) + 1;
}

/** 普通文件夹与智能文件夹同一棵树（#1184）：同一层里普通文件夹在前、智能文件夹在后。 */
export type MixedNode = Omit<FolderNode, "children"> & { smart: boolean; children: MixedNode[] };

/**
 * 键盘挪智能文件夹：Alt + ↑ ↓ 在同层的智能文件夹里挪一格；Alt + → 放进上面那一行（普通文件夹或智能文件夹都行）；
 * Alt + ← 移到外面一层：从智能文件夹里出来排在它后面，从普通文件夹里出来排在外面一层智能文件夹的最前面。
 */
export function smartKeyMove(nodes: MixedNode[], id: string, key: string): FolderMove | null {
  const at = locate(nodes, id) as { parent: MixedNode | null; siblings: MixedNode[] } | undefined;
  if (!at) return null;
  const smart = at.siblings.filter((node) => node.smart);
  const index = smart.findIndex((node) => node.id === id);
  const parent = at.parent?.id ?? null;
  switch (key) {
    case "ArrowUp":
      return index > 0 ? { parent, position: index - 1 } : null;
    case "ArrowDown":
      return index < smart.length - 1 ? { parent, position: index + 1 } : null;
    case "ArrowRight": {
      const above = at.siblings[at.siblings.findIndex((node) => node.id === id) - 1];
      return above ? { parent: above.id, position: LAST } : null;
    }
    case "ArrowLeft": {
      if (!at.parent) return null;
      const outer = locate(nodes, at.parent.id) as { parent: MixedNode | null; siblings: MixedNode[] } | undefined;
      if (!outer) return null;
      const position = at.parent.smart ? outer.siblings.filter((node) => node.smart).indexOf(at.parent) + 1 : 0;
      return { parent: outer.parent?.id ?? null, position };
    }
    default:
      return null;
  }
}
