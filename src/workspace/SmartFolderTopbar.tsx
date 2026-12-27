import { libraryPathHint } from "../library/library-path";
import { useRegisteredLibraries, useWorkspaceDirectories } from "../library/workspaceDirectoriesMirror";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { smartFoldersMirror } from "../state/smartFolders";
import { mixFolders } from "../library/smartFolderTree";
import { scopeTargets, scopeKey } from "../library/smartFolderScope";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FolderSearch, Library } from "kubai-icons-react/line";
import { Menu, MenuItem, MenuPopup, MenuSubmenu } from "../ui/Menu";
import { PICKER_SEARCH_FROM, PickerPopover, type PickerItem } from "../ui/PickerPopover";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import type { SmartFolder } from "../bindings/SmartFolder";
import { SmartFolderQuery } from "../library/SmartFolderQuery";
import type { SmartFolderTopbar } from "./useSmartFolders";

type SmartFolders = SmartFolderTopbar;

const icon = <FolderSearch size={14} trigger="parent" strokeWidth={1.75} />;

/** 图库多得菜单里放不下时，关掉菜单在张数旁边打开的选择浮层：能滚、能查找。同名的图库写出位置。 */
function SaveTargetPicker({
  anchor,
  save,
  onClose,
}: {
  anchor: HTMLElement;
  save: NonNullable<SmartFolders["save"]>;
  onClose: (restore: boolean) => void;
}) {
  const { t } = useTranslation("workspace");
  const { t: destination } = useTranslation("common", { keyPrefix: "saveDestination" });
  const libraries = useRegisteredLibraries().value ?? [];
  const roots = libraries.map((r) => r.library.root);
  const items: PickerItem[] = save.targets.map(({ libraryId, name }) => {
    const root = libraries.find((r) => r.library.id === libraryId)?.library.root;
    const twin = save.targets.some((other) => other.libraryId !== libraryId && other.name === name);
    return {
      id: libraryId,
      label: name,
      icon: <Library size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
      tip: root,
      detail: twin && root ? libraryPathHint(root, roots) : undefined,
    };
  });
  return (
    <PickerPopover
      open
      destination
      anchor={anchor}
      align="end"
      label={t("smartFolders.saveAs")}
      searchLabel={destination("findLibrary")}
      empty={destination("libraryNotFound")}
      items={items}
      value={null}
      onChoose={(libraryId) => {
        onClose(true);
        save.saveAs(libraryId);
      }}
      onClose={onClose}
    />
  );
}

/**
 * 查找框尾部的张数（只在有条件时出现）兼作“存为智能文件夹…”的入口（docs/design/smart-folders.md 第 5 节，Q113）：
 * 不另加常驻按钮。在全部图片里且连着几个图库时，菜单项展开成图库列表；图库多了改开选择浮层（菜单不滚动）。
 * 不能存时张数照旧只是张数。
 */
export function ResultCountMenu({ save, children }: { save: SmartFolders["save"]; children: ReactNode }) {
  const { t } = useTranslation("workspace");
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const toPicker = useRef(false);
  if (!save || save.targets.length === 0) return children;
  const label = t("smartFolders.saveAs");
  return (
    // 张数仍是查找框的状态播报（role="status"），不放进按钮里：按钮垫在张数下面，点张数就是点它。
    <span className="result-count-wrap">
      <Menu.Root
        modal={false}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) toPicker.current = false;
        }}
      >
        {/* 张数前常驻的小图标表示“能存”：悬停时照 Kubai 的动作变形，菜单开着时停在变形后的样子。 */}
        <Menu.Trigger ref={trigger} className="result-count-menu" aria-label={label} data-kubai-trigger>
          <FolderSearch size={12} trigger="parent" hover={open || picking || undefined} strokeWidth={2} />
        </Menu.Trigger>
        {/* 接着开选择浮层时焦点归浮层，关掉浮层再回到这个按钮。 */}
        <MenuPopup width={220} align="end" label={label} finalFocus={() => !toPicker.current}>
          {save.here ? (
            <MenuItem icon={icon} onClick={() => save.saveAs(save.here!.libraryId)}>
              {t("smartFolders.saveAsItem")}
            </MenuItem>
          ) : save.targets.length >= PICKER_SEARCH_FROM ? (
            <MenuItem
              icon={icon}
              onClick={() => {
                toPicker.current = true;
                setPicking(true);
              }}
            >
              {t("smartFolders.saveAsItem")}
            </MenuItem>
          ) : (
            <MenuSubmenu icon={icon} label={label}>
              {save.targets.map((target) => (
                <MenuItem key={target.libraryId} onClick={() => save.saveAs(target.libraryId)}>
                  {target.name}
                </MenuItem>
              ))}
            </MenuSubmenu>
          )}
        </MenuPopup>
      </Menu.Root>
      {picking && trigger.current && (
        <SaveTargetPicker
          anchor={trigger.current}
          save={save}
          onClose={(restore) => {
            setPicking(false);
            if (restore) trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {children}
    </span>
  );
}

/**
 * 打开智能文件夹时查找框最前面的只读条件条（Item #176 P0-2，Q114：条件不放进查找框）：放大镜图标加浅色条件块，
 * 不能删、不算进查找条件；放不下时省略，悬停看全部条件，点它开始编辑条件。
 */
export function SmartFolderLead({
  folder,
  libraryId,
  safe,
  onEdit,
}: {
  folder: SmartFolder;
  libraryId: string;
  safe: boolean;
  onEdit: () => void;
}) {
  const { t } = useTranslation("workspace");
  const { t: label } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const dirs = useWorkspaceDirectories(safe).value;
  const rows = useBackendMirror(smartFoldersMirror, libraryId).value;
  const ordinary = dirs?.providers.find((p) => p.registration.library.id === libraryId)?.sidebar?.folders;
  const target = scopeTargets(mixFolders(ordinary ?? [], rows ?? []).forest).get(scopeKey(folder.scope));
  const invalid = folder.scopeBase.kind === "unavailable";
  const name = invalid
    ? label("unavailable")
    : folder.scope.kind === "library"
      ? label("whole")
      : label("only", { name: target?.name ?? "…" });
  const named = !invalid && folder.scope.kind !== "library";
  const hint = named
    ? [target?.path, label(folder.scope.kind === "folder" ? "children" : "smartHint")].join(" ")
    : name;
  return (
    <Tip
      label={
        <>
          {hint}
          <SmartFolderQuery query={folder.query} libraryId={libraryId} safe={safe} />
        </>
      }
      side="bottom"
    >
      <button
        type="button"
        className="search-lead"
        data-invalid={invalid ? "" : undefined}
        aria-label={[t("smartFolders.editing", { name: folder.name }), hint].join(" ")}
        onClick={onEdit}
        data-kubai-trigger
      >
        {invalid ? <WarnIcon size={14} /> : icon}
        <span className={named ? "smart-folder-scope k-name" : "smart-folder-scope"}>{name}</span>
        <SmartFolderQuery query={folder.query} libraryId={libraryId} safe={safe} />
      </button>
    </Tip>
  );
}
