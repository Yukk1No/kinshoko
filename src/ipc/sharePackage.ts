import { commands } from "../bindings/commands";
import type { RegisteredLibrary } from "../bindings/RegisteredLibrary";
import type { ShareExportOptions } from "../bindings/ShareExportOptions";
import type { SharePackagePreview } from "../bindings/SharePackagePreview";
import type { ShareProgress } from "../bindings/ShareProgress";
import type { ImportSource } from "../bindings/ImportSource";
import { onBackendEvent, type Unlisten } from "./stateEvents";

export type SharePackageProgressEvent = {
  operationId: string;
  action: "export" | "import";
  progress: ShareProgress;
};

export function shareExportPreview(libraryId: string): Promise<SharePackagePreview> {
  return commands.sharePackage.shareExportPreview({ libraryId });
}

export function pickShareExportPath(libraryName: string): Promise<string | null> {
  return commands.sharePackage.pickShareExportPath({ libraryName });
}

export function exportSharePackage(
  libraryId: string,
  path: string,
  options: ShareExportOptions,
  operationId: string,
): Promise<null> {
  return commands.sharePackage.exportSharePackage({ libraryId, path, options, operationId });
}

export function inspectSharePackage(path: string): Promise<SharePackagePreview> {
  return commands.sharePackage.inspectSharePackage({ path });
}

export function pickSharePackagePath(): Promise<string | null> {
  return commands.sharePackage.pickSharePackagePath({});
}

export function sharePackages(source: ImportSource): Promise<string[]> {
  return commands.sharePackage.sharePackages({ source });
}

export function suggestShareLibraryName(base: string): Promise<string> {
  return commands.sharePackage.suggestShareLibraryName({ base });
}

export function importSharePackage(
  path: string,
  parent: string,
  name: string,
  operationId: string,
): Promise<RegisteredLibrary> {
  return commands.sharePackage.importSharePackage({ path, parent, name, operationId });
}

export function cancelSharePackage(operationId: string): Promise<null> {
  return commands.sharePackage.cancelSharePackage({ operationId });
}

export function onSharePackageProgress(handler: (event: SharePackageProgressEvent) => void): Promise<Unlisten> {
  return onBackendEvent("share-package-progress", handler);
}
