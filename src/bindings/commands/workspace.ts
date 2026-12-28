// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { ActionChunk } from "../ActionChunk";
import type { Candidate } from "../Candidate";
import type { CatalogImageTags } from "../CatalogImageTags";
import type { Channel } from "@tauri-apps/api/core";
import type { ConditionTree } from "../ConditionTree";
import type { FolderMove } from "../FolderMove";
import type { FrozenDeleteLibrary } from "../FrozenDeleteLibrary";
import type { FrozenDeleteToken } from "../FrozenDeleteToken";
import type { GroupAddReceipt } from "../GroupAddReceipt";
import type { ImageDetail } from "../ImageDetail";
import type { ImageEdit } from "../ImageEdit";
import type { LibraryBatchFailure } from "../LibraryBatchFailure";
import type { ReferenceGroup } from "../ReferenceGroup";
import type { ScreenRect } from "../ScreenRect";
import type { SearchInput } from "../SearchInput";
import type { SelectionCursor } from "../SelectionCursor";
import type { SelectionHandle } from "../SelectionHandle";
import type { SelectionMutation } from "../SelectionMutation";
import type { SelectionOverview } from "../SelectionOverview";
import type { SelectionPage } from "../SelectionPage";
import type { SelectionSeed } from "../SelectionSeed";
import type { SelectionSummary } from "../SelectionSummary";
import type { Sidebar } from "../Sidebar";
import type { TagGroupView } from "../TagGroupView";
import type { TagLabel } from "../TagLabel";
import type { TagTally } from "../TagTally";
import type { WorkspaceCard } from "../WorkspaceCard";
import type { WorkspaceDirectories } from "../WorkspaceDirectories";
import type { WorkspacePage } from "../WorkspacePage";
import type { WorkspaceQuery } from "../WorkspaceQuery";
import type { WorkspaceSourceTarget } from "../WorkspaceSourceTarget";
import type { WorkspaceStatus } from "../WorkspaceStatus";

export type WorkspaceCommands = {
  catalog_image_tags: Command<"library", { libraryId: string; imageId: string; lang: string }, CatalogImageTags>;
  image: Command<"library", { libraryId: string; imageId: string }, ImageDetail>;
  image_set_tags: Command<"library", { libraryId: string; setKey: string; lang: string }, Array<TagLabel>>;
  selection_overview: Command<"library", { libraryId: string; imageIds: Array<string>; lang: string }, SelectionOverview>;
  workspace_browse: Command<"library", { query: WorkspaceQuery; safeMode: boolean; packed?: boolean | null }, WorkspacePage | ArrayBuffer | number[]>;
  workspace_candidates: Command<"library", { text: string; lang: string; limit: number; safeMode: boolean }, Array<Candidate>>;
  workspace_card: Command<"library", { libraryId: string; imageId: string; safeMode: boolean }, WorkspaceCard>;
  workspace_directories: Command<"library", { safeMode: boolean }, WorkspaceDirectories>;
  workspace_edit_sources: Command<"library", { targets: Array<WorkspaceSourceTarget>; safeMode: boolean; edits: Array<ImageEdit> }, Array<LibraryBatchFailure>>;
  workspace_library_candidates: Command<"library", { libraryId: string; text: string; lang: string; limit: number; safeMode: boolean }, Array<Candidate>>;
  workspace_move_to_folder: Command<"library", { libraryId: string; targets: Array<WorkspaceSourceTarget>; safeMode: boolean; folderId: string; from?: string | null }, Array<FolderMove>>;
  workspace_resolve: Command<"library", { input: SearchInput; lang: string; safeMode: boolean }, ConditionTree>;
  workspace_select_all: Command<"library", { query: WorkspaceQuery; safeMode: boolean; selectedIds?: Array<string> | null }, Array<WorkspaceCard>>;
  workspace_selection_action_chunk: Command<"library", { safeMode: boolean; handle: SelectionHandle; cursor?: SelectionCursor | null; limit: number; onChunk: Channel<ActionChunk>; libraryId?: string | null }, null>;
  workspace_selection_chunk: Command<"library", { query: WorkspaceQuery; safeMode: boolean; start?: [number, number] | null; compact?: boolean | null; leadingCursor?: boolean | null }, ArrayBuffer | number[]>;
  workspace_selection_delete: Command<"library", { handle: SelectionHandle; safeMode: boolean; tokens: Array<FrozenDeleteToken> }, Array<LibraryBatchFailure>>;
  workspace_selection_delete_preview: Command<"library", { handle: SelectionHandle; safeMode: boolean; libraries?: Array<string> | null }, Array<FrozenDeleteLibrary>>;
  workspace_selection_freeze: Command<"library", { safeMode: boolean; query: WorkspaceQuery; seed: SelectionSeed }, SelectionSummary>;
  workspace_selection_mutate: Command<"library", { safeMode: boolean; handle: SelectionHandle; mutation: SelectionMutation }, SelectionSummary>;
  workspace_selection_release: Command<"library", { safeMode: boolean; handle: SelectionHandle }, null>;
  workspace_selection_summary: Command<"library", { safeMode: boolean; handle: SelectionHandle; ids?: Array<string> | null; rows?: Array<number> | null }, SelectionPage>;
  workspace_sidebar: Command<"library", { libraryId: string; safeMode: boolean }, Sidebar>;
  workspace_source_group: Command<"library", { target: WorkspaceSourceTarget; safeMode: boolean; groupId: string; shown?: ScreenRect | null }, ReferenceGroup>;
  workspace_source_group_batch: Command<"library", { targets: Array<WorkspaceSourceTarget>; safeMode: boolean; groupId: string; shown: Array<ScreenRect> }, GroupAddReceipt>;
  workspace_status: Command<"library", { safeMode: boolean }, WorkspaceStatus>;
  workspace_tag_groups: Command<"library", { libraryId: string; lang: string; safeMode: boolean }, Array<TagGroupView>>;
  workspace_top_tags: Command<"library", { lang: string; limit: number; safeMode: boolean }, Array<TagTally>>;
  workspace_undo_move_to_folder: Command<"library", { libraryId: string; targets: Array<WorkspaceSourceTarget>; safeMode: boolean; moves: Array<FolderMove> }, null>;
};

const call = bind<WorkspaceCommands>("library");
export const workspace = {
  catalogImageTags: call("catalog_image_tags"),
  image: call("image"),
  imageSetTags: call("image_set_tags"),
  selectionOverview: call("selection_overview"),
  workspaceBrowse: call("workspace_browse"),
  workspaceCandidates: call("workspace_candidates"),
  workspaceCard: call("workspace_card"),
  workspaceDirectories: call("workspace_directories"),
  workspaceEditSources: call("workspace_edit_sources"),
  workspaceLibraryCandidates: call("workspace_library_candidates"),
  workspaceMoveToFolder: call("workspace_move_to_folder"),
  workspaceResolve: call("workspace_resolve"),
  workspaceSelectAll: call("workspace_select_all"),
  workspaceSelectionActionChunk: call("workspace_selection_action_chunk"),
  workspaceSelectionChunk: call("workspace_selection_chunk"),
  workspaceSelectionDelete: call("workspace_selection_delete"),
  workspaceSelectionDeletePreview: call("workspace_selection_delete_preview"),
  workspaceSelectionFreeze: call("workspace_selection_freeze"),
  workspaceSelectionMutate: call("workspace_selection_mutate"),
  workspaceSelectionRelease: call("workspace_selection_release"),
  workspaceSelectionSummary: call("workspace_selection_summary"),
  workspaceSidebar: call("workspace_sidebar"),
  workspaceSourceGroup: call("workspace_source_group"),
  workspaceSourceGroupBatch: call("workspace_source_group_batch"),
  workspaceStatus: call("workspace_status"),
  workspaceTagGroups: call("workspace_tag_groups"),
  workspaceTopTags: call("workspace_top_tags"),
  workspaceUndoMoveToFolder: call("workspace_undo_move_to_folder"),
};
