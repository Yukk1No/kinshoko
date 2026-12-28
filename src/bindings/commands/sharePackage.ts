// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { NoArgs } from "./client";
import type { RegisteredLibrary } from "../RegisteredLibrary";
import type { ShareExportOptions } from "../ShareExportOptions";
import type { SharePackagePreview } from "../SharePackagePreview";

export type SharePackageCommands = {
  cancel_share_package: Command<"library", { operationId: string }, null>;
  export_share_package: Command<"library", { libraryId: string; path: string; options: ShareExportOptions; operationId: string }, null>;
  import_share_package: Command<"library", { path: string; packageId: string; parent: string; name: string; operationId: string }, RegisteredLibrary>;
  inspect_share_package: Command<"library", { path: string }, SharePackagePreview>;
  pick_share_export_path: Command<"library", { libraryName: string }, string | null>;
  pick_share_package_path: Command<"library", NoArgs, string | null>;
  share_export_preview: Command<"library", { libraryId: string }, SharePackagePreview>;
  suggest_share_library_name: Command<"library", { base: string }, string>;
};

const call = bind<SharePackageCommands>("library");
export const sharePackage = {
  cancelSharePackage: call("cancel_share_package"),
  exportSharePackage: call("export_share_package"),
  importSharePackage: call("import_share_package"),
  inspectSharePackage: call("inspect_share_package"),
  pickShareExportPath: call("pick_share_export_path"),
  pickSharePackagePath: call("pick_share_package_path"),
  shareExportPreview: call("share_export_preview"),
  suggestShareLibraryName: call("suggest_share_library_name"),
};
