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
export function scopeTargets(forest: MixedNode[]) {
  const targets = new Map<string, { scope: SmartFolderScope; name: string; path: string }>();
  const visit = (nodes: MixedNode[], prefix: string) => {
    for (const node of nodes) {
      const path = prefix + node.name;
      const scope: SmartFolderScope = { kind: node.smart ? "smartFolder" : "folder", id: node.id };
      targets.set(scopeKey(scope), { scope, name: node.name, path });
      visit(node.children, path + " / ");
    }
  };
  visit(forest, "");
  return targets;
}
