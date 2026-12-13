import { useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FolderSearch } from "kubai-icons-react/line";
import { Menu, MenuItem, MenuPopup, MenuSubmenu } from "../ui/Menu";
import type { SmartFolderTopbar } from "./useSmartFolders";

type SmartFolders = SmartFolderTopbar;

const icon = <FolderSearch size={14} trigger="parent" strokeWidth={1.75} />;

/**
 * 查找框尾部的张数（只在有条件时出现）兼作“存为智能文件夹”的入口（docs/design/smart-folders.md 第 5 节，Q113）：
 * 不另加常驻按钮。在全部图片里且连着几个图库时，菜单项展开成图库列表。不能存时张数照旧只是张数。
 */
export function ResultCountMenu({ save, children }: { save: SmartFolders["save"]; children: ReactNode }) {
  const { t } = useTranslation("workspace");
  // 菜单收完才开始存：名字框在侧栏里出现、拿到焦点，不会被关菜单时的焦点归还抢走（名字框失焦就算放弃）。
  const chosen = useRef<string | null>(null);
  const latest = useRef(save);
  latest.current = save;
  if (!save || save.targets.length === 0) return children;
  const label = t("smartFolders.saveAs");
  return (
    // 张数仍是查找框的状态播报（role="status"），不放进按钮里：按钮垫在张数下面，点张数就是点它。
    <span className="result-count-wrap">
      <Menu.Root
        modal={false}
        onOpenChangeComplete={(open) => {
          const libraryId = chosen.current;
          chosen.current = null;
          // 关完以后菜单还会把焦点交回触发器：再等一帧。
          if (!open && libraryId) requestAnimationFrame(() => latest.current?.saveAs(libraryId));
        }}
      >
        <Menu.Trigger className="result-count-menu" aria-label={label} data-kubai-trigger />
        <MenuPopup width={220} align="end" label={label}>
          {save.here ? (
            <MenuItem icon={icon} onClick={() => (chosen.current = save.here!.libraryId)}>
              {label}
            </MenuItem>
          ) : (
            <MenuSubmenu icon={icon} label={label}>
              {save.targets.map((target) => (
                <MenuItem key={target.libraryId} onClick={() => (chosen.current = target.libraryId)}>
                  {target.name}
                </MenuItem>
              ))}
            </MenuSubmenu>
          )}
        </MenuPopup>
      </Menu.Root>
      {children}
    </span>
  );
}

/** 编辑智能文件夹的条件时，查找框旁的“保存”“取消”。 */
export function SmartFolderEditBar({ editing }: { editing: SmartFolders["editing"] }) {
  const { t } = useTranslation("workspace");
  if (!editing) return null;
  return (
    <div className="smart-folder-edit" role="group" aria-label={t("smartFolders.editing", { name: editing.name })}>
      <button type="button" className="k-btn is-sm" onClick={editing.cancel}>
        {t("smartFolders.cancel")}
      </button>
      <button type="button" className="k-btn is-sm is-primary" disabled={!editing.canSave} onClick={editing.save}>
        {t("smartFolders.save")}
      </button>
    </div>
  );
}
