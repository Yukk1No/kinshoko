import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { SelectionFolderPicker } from "../library/SelectionFolderPicker";
import { useWorkspaceDirectories } from "../library/workspaceDirectoriesMirror";
import { workspaceSidebarKey, workspaceSidebarMirror } from "../state/library";
import { PointPicker } from "./PointPicker";
import type { FolderPut } from "./putInFolder";

/** 右键的“移到文件夹…”：关掉菜单，在指针处打开这个图库的文件夹名单。 */
export type FolderPick = {
  libraryId: string;
  from: string | null;
  point: { x: number; y: number };
  choose: (put: FolderPut) => void;
};

export function WallFolderPicker({
  pick,
  safe,
  onClose,
  onError,
}: {
  pick: FolderPick;
  safe: boolean;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  const sidebar = useBackendMirror(workspaceSidebarMirror, workspaceSidebarKey(pick.libraryId, safe));
  const directories = useWorkspaceDirectories(safe).value;
  const counts = directories?.providers.find((p) => p.registration.library.id === pick.libraryId)?.descendants;
  const folders = sidebar.value?.folders;
  useMirrorErrorReport(sidebar.error, (error) => {
    onError(error);
    if (!folders) onClose();
  });
  return (
    <PointPicker point={pick.point} onClose={onClose}>
      {({ ready, anchor, close }) => (
        <SelectionFolderPicker
          open={ready && folders !== undefined}
          anchor={anchor}
          moving={pick.from !== null}
          folders={folders ?? []}
          counts={counts}
          onClose={close}
          onChoose={(folderId, name) => {
            close(true);
            pick.choose({ libraryId: pick.libraryId, folderId, name, from: pick.from });
          }}
        />
      )}
    </PointPicker>
  );
}
