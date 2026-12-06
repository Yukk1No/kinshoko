// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { CatalogApproxEdit } from "../CatalogApproxEdit";
import type { CatalogApproxView } from "../CatalogApproxView";
import type { CatalogCorrection } from "../CatalogCorrection";
import type { CatalogGroupEdit } from "../CatalogGroupEdit";
import type { CatalogGroupView } from "../CatalogGroupView";
import type { CatalogNameEdit } from "../CatalogNameEdit";
import type { CatalogTag } from "../CatalogTag";
import type { DeletedCatalogGroup } from "../DeletedCatalogGroup";
import type { LegacyNameDecision } from "../LegacyNameDecision";
import type { LegacyNameMigrationPreview } from "../LegacyNameMigrationPreview";
import type { LegacyNameMigrationWorkspace } from "../LegacyNameMigrationWorkspace";
import type { NoArgs } from "./client";
import type { TagAlias } from "../TagAlias";
import type { TagCatalogWorkspace } from "../TagCatalogWorkspace";
import type { TagEdit } from "../TagEdit";
import type { TagGroupView } from "../TagGroupView";
import type { TagNamespace } from "../TagNamespace";
import type { Vocabulary } from "../Vocabulary";

export type TagsCommands = {
  add_tag_alias: Command<"library", { libraryId: string; tagId: string; alias: TagAlias }, null>;
  confirm_legacy_names: Command<"library", { revision: number; decisions: Array<LegacyNameDecision> }, LegacyNameMigrationWorkspace>;
  correct_tag_mapping: Command<"library", { libraryId: string; localTagId: string; correction: CatalogCorrection }, TagCatalogWorkspace>;
  create_shared_tag_group: Command<"library", { name: string; namespace?: TagNamespace | null }, string>;
  delete_shared_tag_group: Command<"library", { groupId: string; safeMode: boolean }, DeletedCatalogGroup>;
  edit_shared_approx: Command<"library", { edit: CatalogApproxEdit; safeMode: boolean }, null>;
  edit_shared_tag_group: Command<"library", { edit: CatalogGroupEdit; safeMode: boolean }, null>;
  edit_tag_name: Command<"library", { catalogId: string; edit: CatalogNameEdit }, TagCatalogWorkspace>;
  edit_tags: Command<"library", { libraryId: string; imageIds: Array<string>; edits: Array<TagEdit> }, null>;
  inspect_tag_catalog: Command<"library", NoArgs, TagCatalogWorkspace>;
  plan_legacy_names: Command<"library", NoArgs, LegacyNameMigrationWorkspace>;
  preview_legacy_names: Command<"library", { revision: number; decisions: Array<LegacyNameDecision> }, LegacyNameMigrationPreview>;
  publish_tag_definitions: Command<"library", { libraryId: string }, TagCatalogWorkspace>;
  remove_tag_alias: Command<"library", { libraryId: string; tagId: string; alias: string }, null>;
  restore_shared_tag_group: Command<"library", { deleted: DeletedCatalogGroup }, null>;
  shared_personal_approx: Command<"library", { lang: string; safeMode: boolean }, CatalogApproxView>;
  shared_tag_groups: Command<"library", { lang: string; safeMode: boolean }, Array<CatalogGroupView>>;
  tag_groups: Command<"library", { libraryId: string; lang: string }, Array<TagGroupView>>;
  tag_name_conflict_tags: Command<"library", { libraryId: string; tagId: string }, Array<CatalogTag>>;
  vocabulary: Command<"library", { libraryId: string }, Vocabulary>;
};

const call = bind<TagsCommands>("library");
export const tags = {
  addTagAlias: call("add_tag_alias"),
  confirmLegacyNames: call("confirm_legacy_names"),
  correctTagMapping: call("correct_tag_mapping"),
  createSharedTagGroup: call("create_shared_tag_group"),
  deleteSharedTagGroup: call("delete_shared_tag_group"),
  editSharedApprox: call("edit_shared_approx"),
  editSharedTagGroup: call("edit_shared_tag_group"),
  editTagName: call("edit_tag_name"),
  editTags: call("edit_tags"),
  inspectTagCatalog: call("inspect_tag_catalog"),
  planLegacyNames: call("plan_legacy_names"),
  previewLegacyNames: call("preview_legacy_names"),
  publishTagDefinitions: call("publish_tag_definitions"),
  removeTagAlias: call("remove_tag_alias"),
  restoreSharedTagGroup: call("restore_shared_tag_group"),
  sharedPersonalApprox: call("shared_personal_approx"),
  sharedTagGroups: call("shared_tag_groups"),
  tagGroups: call("tag_groups"),
  tagNameConflictTags: call("tag_name_conflict_tags"),
  vocabulary: call("vocabulary"),
};
