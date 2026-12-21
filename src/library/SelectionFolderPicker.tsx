import { Popover } from "@base-ui/react/popover";
import { Folder, Search } from "kubai-icons-react/line";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../keymap/escape";
import { Combobox } from "../ui/Combobox";
import type { folderChoices } from "./SaveDestination";

/** 动态的目的地属于可查找、可滚动的列表。只认选中的 ID，不拿同名末段猜位置。 */
export function SelectionFolderPicker({
  anchor,
  folders,
  onChoose,
  onClose,
}: {
  anchor: HTMLButtonElement;
  folders: ReturnType<typeof folderChoices>;
  onChoose: (id: string) => void;
  onClose: (restore: boolean) => void;
}) {
  const { t } = useTranslation("inspector", { keyPrefix: "selection" });
  const input = useRef<HTMLInputElement>(null);
  // 只有刚输入时就唯一的匹配才默认高亮。目录重读后缩到一条，不能接走原来的回车。
  const tree = JSON.stringify(folders);
  const [query, setQuery] = useState({ value: "", tree });
  const needle = query.value.trim().toLocaleLowerCase();
  const options = folders
    .filter((f) => f.path.toLocaleLowerCase().includes(needle))
    .map((f) => ({
      id: JSON.stringify([f.id, f.path]),
      folderId: f.id,
      label: f.path,
      icon: <Folder size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
    }));
  return (
    <Popover.Root
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.event.target instanceof Node && anchor.contains(details.event.target)) return;
        onClose(details.reason !== "outside-press" && details.reason !== "focus-out");
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          className="k-positioner"
          anchor={anchor}
          side="top"
          align="center"
          sideOffset={10}
          collisionPadding={8}
        >
          <Popover.Popup
            className="k-popup selection-folder-picker"
            aria-label={t("moveToFolder")}
            initialFocus={input}
            finalFocus={false}
          >
            <Combobox
              embedded
              listNavigation
              label={t("findFolder")}
              placeholder={t("findFolder")}
              leading={<Search size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />}
              inputRef={input}
              value={query.value}
              onValueChange={(value) => setQuery({ value, tree })}
              options={options}
              autoHighlight={!!needle && query.tree === tree && options.length === 1}
              empty={t("folderNotFound")}
              onKeyDown={(event) => {
                if (escapeKey(event)) onClose(true);
              }}
              onSelect={(option) => onChoose(option.folderId)}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
