import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { BrowseScope } from "../bindings/BrowseScope";

export function isTrashScope(scope?: WorkspaceScope | BrowseScope | null): boolean {
  return scope?.kind === "trash" || (scope?.kind === "library" && scope.scope.kind === "trash");
}
