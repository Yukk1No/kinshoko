import { ChevronDown, Download, FileImage, FolderOpen, Library, ListChecks } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Menu, MenuItem, MenuPopup } from "./Menu";
import { Tip } from "./Tip";

/** Eagle has no lucide icon; a small line mark in the same weight. */
const EagleMark = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3 14c4-1 6-4 9-9 1 4 3 6 9 7-4 1-7 3-9 8-1-3-4-5-9-6Z" />
  </svg>
);

/**
 * 导入（设计系统 ImportButton）：顶栏里一个无底的按钮，点开菜单再选来源：图片（Ctrl O）、文件夹、从 Eagle 导入、
 * 图库文件。整个按钮只有这一个动作；最常用的导入图片有快捷键，拖进窗口也能直接导入。
 * 导入进行中、回收站里（`canStart` 为否）不能开始新的导入，但运行中与已结束的任务仍能从菜单打开。
 */
export function ImportButton({
  onFiles,
  onFolder,
  onEagle,
  onSharePackage,
  onShowTasks,
  busy = false,
  eagleBusy = false,
  canStart = true,
}: {
  onFiles: () => void;
  onFolder: () => void;
  onEagle: () => void;
  onSharePackage: () => void;
  onShowTasks?: () => void;
  busy?: boolean;
  eagleBusy?: boolean;
  canStart?: boolean;
}) {
  const { t } = useTranslation("shell", { keyPrefix: "import" });
  return (
    <Menu.Root modal={false}>
      <Tip label={t("label")}>
        <Menu.Trigger
          className="k-import"
          aria-label={busy ? t("busyLabel") : t("label")}
          aria-busy={busy || undefined}
          disabled={busy && !onShowTasks}
          data-kubai-trigger
        >
          <Download size={18} strokeWidth={1.75} aria-hidden="true" trigger="parent" />
          <ChevronDown className="k-import-chev" size={12} aria-hidden="true" trigger="none" strokeWidth={2} />
        </Menu.Trigger>
      </Tip>
      <MenuPopup align="end" sideOffset={8} width={220}>
        <MenuItem
          icon={<FileImage size={14} trigger="parent" strokeWidth={1.75} />}
          kbd="Ctrl O"
          data-guide="import-files"
          disabled={busy || !canStart}
          onClick={onFiles}
        >
          {t("files")}
        </MenuItem>
        <MenuItem
          icon={<FolderOpen size={14} trigger="parent" strokeWidth={1.75} />}
          disabled={busy || !canStart}
          onClick={onFolder}
        >
          {t("folder")}
        </MenuItem>
        <MenuItem icon={<EagleMark />} disabled={busy || eagleBusy || !canStart} onClick={onEagle}>
          {eagleBusy ? t("findingEagle") : t("eagle")}
        </MenuItem>
        <MenuItem
          icon={<Library size={14} trigger="parent" strokeWidth={1.75} />}
          disabled={busy || !canStart}
          onClick={onSharePackage}
        >
          {t("libraryFile")}
        </MenuItem>
        {onShowTasks && (
          <MenuItem icon={<ListChecks size={14} trigger="parent" strokeWidth={1.75} />} onClick={onShowTasks}>
            {t("tasks")}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}
