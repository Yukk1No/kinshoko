import { FolderPlus } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { WorkspaceDirectory } from "../../bindings/WorkspaceDirectory";
import { useSaveDestination } from "../../library/SaveDestination";
import { libraryPathHint } from "../../library/library-path";
import { Menu, MenuItem, MenuRadioItem, MenuSeparator } from "../../ui/Menu";

/** 菜单里的一个图库：`hint` 是同名图库的路径提示，`offline` 的只显示不能选。 */
export type LibraryRow = { id: string; name: string; hint: string | null; offline: boolean };

/**
 * 订阅收进哪个图库的选项（#739）：只选图库，不选文件夹。列出能收进去的图库；同名的带上最短能分开的路径；
 * 正在用的图库不可用（离线或没打开）时也列出来，但不能选。
 */
export function libraryRows(providers: readonly WorkspaceDirectory[], current: string | null): LibraryRow[] {
  const usable = providers.filter((p) => !p.registration.unavailable && p.sidebar);
  const shown = usable.map((p) => p.registration.library);
  const sameName = (name: string) => shown.filter((l) => l.name.toLowerCase() === name.toLowerCase());
  const rows: LibraryRow[] = shown.map((library) => {
    const twins = sameName(library.name);
    return {
      id: library.id,
      name: library.name,
      hint:
        twins.length > 1
          ? libraryPathHint(
              library.root,
              twins.map((l) => l.root),
            )
          : null,
      offline: false,
    };
  });
  if (current && !rows.some((row) => row.id === current)) {
    const known = providers.find((p) => p.registration.library.id === current)?.registration.library;
    rows.unshift({ id: current, name: known?.name ?? "", hint: null, offline: true });
  }
  return rows;
}

/** 当前图库的名字与能不能用；没有设图库时 `name` 为空。 */
export function useLibraryRows(current: string | null) {
  const { providers } = useSaveDestination();
  const rows = libraryRows(providers, current);
  const row = current ? rows.find((r) => r.id === current) : undefined;
  return { rows, name: row?.name ?? "", offline: !!row?.offline };
}

/** 放在 `MenuPopup` 里的图库单选，末尾是“新建图库…”。 */
export function LibraryChoiceItems({
  current,
  disabled,
  onPick,
  onCreate,
}: {
  current: string | null;
  disabled?: boolean;
  onPick: (libraryId: string) => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const { rows } = useLibraryRows(current);
  return (
    <>
      <Menu.RadioGroup value={current ?? ""} onValueChange={(value) => onPick(String(value))}>
        {rows.map((row) => (
          <MenuRadioItem key={row.id} value={row.id} disabled={disabled || row.offline}>
            {row.offline
              ? row.name
                ? t("compass.libraryOfflineOption", { name: row.name })
                : t("compass.libraryOffline")
              : row.hint
                ? t("compass.libraryHint", { name: row.name, path: row.hint })
                : row.name}
          </MenuRadioItem>
        ))}
      </Menu.RadioGroup>
      <MenuSeparator />
      <MenuItem
        icon={<FolderPlus size={14} strokeWidth={1.75} trigger="parent" />}
        disabled={disabled}
        onClick={onCreate}
      >
        {t("browse.newLibrary")}
      </MenuItem>
    </>
  );
}
