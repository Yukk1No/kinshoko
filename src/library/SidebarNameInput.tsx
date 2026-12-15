import { Folder, FolderSearch } from "kubai-icons-react/line";
import { NameInput } from "../ui/NameInput";

/**
 * 侧栏里原地的名字框（新建与改名，文件夹与智能文件夹）：和一行同样的位置，左边留着这一行的图标，
 * 框从名字那一列开始，右边到张数那一列（design/ui-system/window-frame-and-sidebar.md）。
 */
export function SidebarNameInput({
  smart,
  label,
  initial,
  onDone,
}: {
  smart: boolean;
  label: string;
  initial: string;
  onDone: (name: string | null) => void;
}) {
  const Icon = smart ? FolderSearch : Folder;
  return (
    <div className="sidebar-name" data-smart={smart || undefined}>
      <span className="k-row-icon" aria-hidden="true">
        <Icon size={15} trigger="none" strokeWidth={1.75} />
      </span>
      <NameInput label={label} initial={initial} onDone={onDone} />
    </div>
  );
}
