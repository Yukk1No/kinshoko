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
  // 菜单一开始收起就开始存：名字框在侧栏里出现、马上拿到焦点，手快打的第一个字也进名字框。点菜单项时
  // 菜单还开着，会把焦点拉回高亮的那一行，所以等它开始收起；从图库列表（子菜单）里挑的再等一帧，子菜单
  // 那一帧还开着。收起时不把焦点交回张数（名字框失焦就算放弃）；没选就关上时照常交回。
  const chosen = useRef<string | null>(null);
  const latest = useRef(save);
  latest.current = save;
  if (!save || save.targets.length === 0) return children;
  const label = t("smartFolders.saveAs");
  const keepFocus = () => chosen.current === null;
  return (
    // 张数仍是查找框的状态播报（role="status"），不放进按钮里：按钮垫在张数下面，点张数就是点它。
    <span className="result-count-wrap">
      <Menu.Root
        modal={false}
        onOpenChange={(open) => {
          if (open) chosen.current = null;
          else if (chosen.current) {
            const libraryId = chosen.current;
            const start = () => latest.current?.saveAs(libraryId);
            if (latest.current?.here) start();
            else requestAnimationFrame(start);
          }
        }}
      >
        <Menu.Trigger className="result-count-menu" aria-label={label} data-kubai-trigger />
        <MenuPopup width={220} align="end" label={label} finalFocus={keepFocus}>
          {save.here ? (
            <MenuItem icon={icon} onClick={() => (chosen.current = save.here!.libraryId)}>
              {label}
            </MenuItem>
          ) : (
            <MenuSubmenu icon={icon} label={label} finalFocus={keepFocus}>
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
