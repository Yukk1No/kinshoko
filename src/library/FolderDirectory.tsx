import { createContext, use } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Folder } from "kubai-icons-react/line";
import type { ImageDetail } from "../bindings/ImageDetail";
import { errorText, isCursorExpired, isLensChanged } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { workspaceSidebarKey, workspaceSidebarMirror } from "../state/library";
import { useOptionalToast, type ToastApi } from "../ui/Toast";
import { folderPath } from "./WorkspacePaneRows";

/** 工作区给详情面板的跳转：正在看哪个文件夹，以及怎样带着这张图去另一个。 */
export type FolderJump = {
  current: { libraryId: string; folderId: string } | null;
  open: (libraryId: string, folderId: string, imageId: string) => void;
};

export const FolderJumpContext = createContext<FolderJump | null>(null);

/** 读取失败的提示还开着：换图会重读一遍，不再叠一条。按提示栈记，关掉后下次失败照常说。 */
const failureOpen = new WeakSet<ToastApi>();

/** 过期重读和视角切换不是读取失败。 */
const passing = (error: unknown) => isCursorExpired(error) || isLensChanged(error);

/**
 * 这张图所在的文件夹（#519）：写完整层级，点一行跳过去。正在看的那个文件夹不列；一行都没有时整块不出现。
 * 回收站里的图、树里找不到的文件夹只写名字：跳过去也看不到这张图。
 */
export function FolderDirectory({
  libraryId,
  detail,
  safeMode,
}: {
  libraryId: string;
  detail: ImageDetail;
  safeMode: boolean;
}) {
  const { t } = useTranslation("inspector");
  const jump = use(FolderJumpContext);
  const sidebar = useBackendMirror(
    workspaceSidebarMirror,
    workspaceSidebarKey(libraryId, safeMode),
    detail.folders.length > 0,
  );
  const toast = useOptionalToast();
  useMirrorErrorReport(
    sidebar.error,
    (error) => {
      if (!toast || failureOpen.has(toast)) return;
      failureOpen.add(toast);
      toast.error(t("folders.readFailed", { error: errorText(error) }), { onClose: () => failureOpen.delete(toast) });
    },
    passing,
  );
  const current = jump?.current?.libraryId === libraryId ? jump.current.folderId : null;
  const folders = detail.folders.filter((folder) => folder.id !== current);
  if (folders.length === 0) return null;
  // 点过的行随即消失，下面的行顶到指针下面：连点的第二下不接管焦点，否则回车会跳去另一个文件夹。
  return (
    <section
      className="insp-sec selection-folders"
      aria-label={t("folders.label")}
      onMouseDown={(e) => {
        if (e.detail > 1) e.preventDefault();
      }}
    >
      <h4>
        <Folder size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
        {t("folders.title")}
      </h4>
      <ul className="insp-dirs">
        {folders.map((folder) => {
          const found = sidebar.value ? folderPath(sidebar.value.folders, folder.id) : null;
          const path = found ?? [folder.name];
          const text = (
            <>
              {path.length > 1 && <span className="insp-dir-up">{`${path.slice(0, -1).join(" / ")} / `}</span>}
              <span className="insp-dir-leaf">{path.at(-1)}</span>
            </>
          );
          return (
            <li key={folder.id}>
              {jump && found && detail.deletedAt === null ? (
                <button
                  type="button"
                  className="insp-dir"
                  onClick={() => jump.open(libraryId, folder.id, detail.id)}
                  data-kubai-trigger
                >
                  <span>{text}</span>
                  <ChevronRight size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
                </button>
              ) : (
                <span className="insp-dir">{text}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
