import { Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import { PickerField } from "../ui/PickerField";
import type { PickerItem } from "../ui/PickerPopover";
import { libraryPathHint } from "./library-path";

/**
 * 保存位置里的“图库”：触发器只写图库名，位置在悬停提示里。展开后，只有重名的图库才在名称下写一小段路径来区分；
 * 没连接的图库留在单子里，写“未连接”，不能选。
 */
export function SaveLibraryField({
  label,
  libraryId,
  providers,
  disabled,
  onChange,
}: {
  label: string;
  libraryId: string | null;
  providers: WorkspaceDirectory[];
  disabled: boolean;
  onChange: (libraryId: string) => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "saveDestination" });
  const libraries = providers.map((p) => p.registration.library);
  const roots = libraries.map((l) => l.root);
  const shown = libraries.find((l) => l.id === libraryId);
  const items: PickerItem[] = [
    ...(libraryId !== null && !shown ? [{ id: libraryId, label: t("libraryClosed"), disabled: true }] : []),
    ...providers.map((p) => {
      const library = p.registration.library;
      const offline = !!p.registration.unavailable || !p.sidebar;
      const twin = libraries.some((l) => l.id !== library.id && l.name === library.name);
      const hints = [twin && libraryPathHint(library.root, roots), offline && t("libraryOffline")].filter(Boolean);
      return {
        id: library.id,
        label: library.name,
        icon: <Library size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
        tip: library.root,
        reason: library.root,
        detail: hints.length ? hints.join(t("detailJoin")) : undefined,
        disabled: offline,
      };
    }),
  ];
  return (
    <PickerField
      label={label}
      icon={<Library size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />}
      shown={shown?.name ?? t(libraryId === null ? "chooseLibrary" : "libraryClosed")}
      tip={shown?.root}
      items={items}
      value={libraryId}
      onChoose={(id) => {
        if (id !== libraryId) onChange(id);
      }}
      searchLabel={t("findLibrary")}
      empty={t("libraryNotFound")}
      disabled={disabled}
    />
  );
}
