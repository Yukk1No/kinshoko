import { useMemo, useState, useSyncExternalStore } from "react";
import { ChevronDown, FolderPlus } from "lucide-react";
import { CreateLibraryDialog, type CreatedLibrary } from "../../../src/library/CreateLibrary";
import { libraryPathHint } from "../../../src/library/library-path";
import { Menu, MenuItem, MenuPopup, MenuRadioItem, MenuSeparator } from "../../../src/ui/Menu";
import { WarnIcon } from "../../../src/ui/WarnIcon";
import { protoStore } from "./store";

export function useLibraryMenuEntries() {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  return useMemo(() => {
    const roots = snap.libraries.map((l) => l.root);
    const counts = new Map<string, number>();
    for (const l of snap.libraries) counts.set(l.name, (counts.get(l.name) ?? 0) + 1);
    return snap.libraries.map((l) => ({
      library: l,
      duplicate: (counts.get(l.name) ?? 0) > 1,
      pathHint: libraryPathHint(l.root, roots),
    }));
  }, [snap.libraries]);
}

export function useLibraryMeta(libraryId: string) {
  const entries = useLibraryMenuEntries();
  const entry = entries.find((e) => e.library.id === libraryId);
  const offline = !entry || entry.library.unavailable;
  const name = entry ? entry.library.name : "原图库不在了";
  const label = offline && entry ? `${entry.library.name}（离线）` : name;
  return { label, name, offline };
}

export function ProtoLibraryChoices({
  currentLibraryId,
  onPick,
  onCreate,
}: {
  currentLibraryId: string | null;
  onPick: (libraryId: string, newLibName?: string) => void;
  onCreate: () => void;
}) {
  const entries = useLibraryMenuEntries();
  return (
    <>
      <Menu.RadioGroup value={currentLibraryId ?? ""} onValueChange={(v) => onPick(String(v))}>
        {entries.map(({ library, duplicate, pathHint }) => (
          <MenuRadioItem
            key={library.id}
            value={library.id}
            disabled={library.unavailable}
            meta={
              library.unavailable
                ? `${pathHint}  未打开`
                : duplicate
                  ? pathHint
                  : undefined
            }
          >
            {library.name}
          </MenuRadioItem>
        ))}
      </Menu.RadioGroup>
      <MenuSeparator />
      <MenuItem icon={<FolderPlus size={14} />} onClick={onCreate}>
        新建图库…
      </MenuItem>
    </>
  );
}

/** #739：所有持续自动订阅（画师、榜单、我的收藏）仅选图库根，并支持同名消歧、离线提示与末尾「新建图库…」。 */
export function ProtoLibraryChip({
  libraryId,
  onPick,
}: {
  libraryId: string;
  onPick: (libraryId: string, newLibName?: string) => void;
}) {
  const { label, offline } = useLibraryMeta(libraryId);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          className={`k-btn is-sm pw-library-chip${offline ? " p737-chip-offline" : ""}`}
          aria-label={`更改自动收进的图库：当前 ${label}`}
        >
          {offline ? (
            <>
              <WarnIcon />
              <span className="k-label">{label}</span>
            </>
          ) : (
            <>
              <span className="k-label">收进</span>
              <span className="k-name">「{label}」</span>
            </>
          )}
          <ChevronDown size={14} aria-hidden="true" />
        </Menu.Trigger>
        <MenuPopup label="自动订阅收进哪个图库" width={280}>
          <ProtoLibraryChoices
            currentLibraryId={libraryId}
            onPick={(id) => onPick(id)}
            onCreate={() => setCreating(true)}
          />
        </MenuPopup>
      </Menu.Root>
      {creating && (
        <CreateLibraryDialog
          opens
          onClose={() => setCreating(false)}
          onCreated={(created: CreatedLibrary) => {
            setCreating(false);
            onPick(created.id, created.name);
          }}
        />
      )}
    </>
  );
}
