import type { SmartFolderScope } from "../bindings/SmartFolderScope";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { MixedNode } from "./folderMove";
export const whole: SmartFolderScope = { kind: "library" };
export function browseScope(libraryId: string, scope: SmartFolderScope): WorkspaceScope {
  if (scope.kind === "smartFolder") return { ...scope, libraryId };
  return {
    kind: "library",
    libraryId,
    scope: scope.kind === "folder" ? { kind: "folderTree", id: scope.id } : { kind: "all" },
  };
}
export function scopeKey(scope: SmartFolderScope) {
  return scope.kind === "library" ? scope.kind : scope.kind + ":" + scope.id;
}

type Target = { node: MixedNode; depth: number; scope: SmartFolderScope; name: string; path: string };
const byForest = new WeakMap<MixedNode[], ReadonlyMap<string, Target>>();

export function scopeTargets(forest: MixedNode[]): ReadonlyMap<string, Target> {
  const cached = byForest.get(forest);
  if (cached) return cached;
  const targets = new Map<string, Target>();
  const visit = (nodes: MixedNode[], prefix: string, depth: number) => {
    for (const node of nodes) {
      const path = prefix + node.name;
      const scope: SmartFolderScope = { kind: node.smart ? "smartFolder" : "folder", id: node.id };
      targets.set(scopeKey(scope), { node, depth, scope, name: node.name, path });
      visit(node.children, path + " / ", depth + 1);
    }
  };
  visit(forest, "", 0);
  byForest.set(forest, targets);
  return targets;
}
