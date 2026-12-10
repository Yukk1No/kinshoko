// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { ApproxRelation } from "../ApproxRelation";
import type { Candidate } from "../Candidate";
import type { EagleTagMapping } from "../EagleTagMapping";
import type { LibraryInfo } from "../LibraryInfo";
import type { LibraryRegistration } from "../LibraryRegistration";
import type { MappedExternal } from "../MappedExternal";
import type { NoArgs } from "./client";
import type { RatingCandidate } from "../RatingCandidate";
import type { RegisteredLibrary } from "../RegisteredLibrary";
import type { SafeModeScope } from "../SafeModeScope";
import type { SaveDestination } from "../SaveDestination";
import type { SaveMemory } from "../SaveMemory";
import type { ShellSettingsView } from "../ShellSettingsView";

export type LibraryCommands = {
  create_library: Command<"library", { parent: string; name: string }, LibraryInfo>;
  create_library_unopened: Command<"library", { parent: string; name: string }, RegisteredLibrary>;
  current_library: Command<"library", NoArgs, LibraryInfo | null>;
  eagle_tag_mapping: Command<"library", { libraryId: string; lang: string }, EagleTagMapping>;
  external_suggestions: Command<"library", { text: string; limit: number }, Array<string>>;
  map_tag_external: Command<"library", { libraryId: string; tagId: string; external: string }, MappedExternal>;
  pictures_folder: Command<"library", NoArgs, string | null>;
  rating_candidates: Command<"library", { text: string; safeMode: boolean }, Array<RatingCandidate>>;
  register_library: Command<"library", { root: string }, LibraryInfo>;
  registered_libraries: Command<"library", NoArgs, Array<LibraryRegistration>>;
  remember_import_destination: Command<"library", { destination: SaveDestination }, null>;
  remember_new_library_parent: Command<"library", { parent: string }, null>;
  remember_pixiv_destination: Command<"library", { destination: SaveDestination }, null>;
  remember_subscription_destination: Command<"library", { destination: SaveDestination }, null>;
  rename_library: Command<"library", { libraryId: string; name: string }, null>;
  safe_mode: Command<"library", NoArgs, boolean>;
  save_memory: Command<"library", NoArgs, SaveMemory>;
  search_candidates: Command<"library", { libraryId: string; text: string; lang: string; limit: number; safeMode: boolean }, Array<Candidate>>;
  set_safe_mode: Command<"library", { on: boolean }, boolean>;
  set_safe_mode_scope: Command<"library", { scope: SafeModeScope }, ShellSettingsView>;
  set_source_name_lang: Command<"library", { libraryId: string; tagId: string; name: string; lang: string }, null>;
  set_tag_approx: Command<"library", { libraryId: string; a: string; b: string; relation: ApproxRelation }, null>;
  switch_library: Command<"library", { libraryId: string }, LibraryInfo>;
  unregister_library: Command<"library", { libraryId: string }, null>;
};

const call = bind<LibraryCommands>("library");
export const library = {
  createLibrary: call("create_library"),
  createLibraryUnopened: call("create_library_unopened"),
  currentLibrary: call("current_library"),
  eagleTagMapping: call("eagle_tag_mapping"),
  externalSuggestions: call("external_suggestions"),
  mapTagExternal: call("map_tag_external"),
  picturesFolder: call("pictures_folder"),
  ratingCandidates: call("rating_candidates"),
  registerLibrary: call("register_library"),
  registeredLibraries: call("registered_libraries"),
  rememberImportDestination: call("remember_import_destination"),
  rememberNewLibraryParent: call("remember_new_library_parent"),
  rememberPixivDestination: call("remember_pixiv_destination"),
  rememberSubscriptionDestination: call("remember_subscription_destination"),
  renameLibrary: call("rename_library"),
  safeMode: call("safe_mode"),
  saveMemory: call("save_memory"),
  searchCandidates: call("search_candidates"),
  setSafeMode: call("set_safe_mode"),
  setSafeModeScope: call("set_safe_mode_scope"),
  setSourceNameLang: call("set_source_name_lang"),
  setTagApprox: call("set_tag_approx"),
  switchLibrary: call("switch_library"),
  unregisterLibrary: call("unregister_library"),
};
