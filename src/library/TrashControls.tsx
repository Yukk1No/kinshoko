import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { Trash } from "kubai-icons-react/line";
import type { WorkspaceDirectory } from "../bindings/WorkspaceDirectory";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { MenuItem } from "../ui/Menu";
import { Select } from "../ui/Select";
import { libraryDisplayNames } from "./library-path";
import { TrashRow } from "./WorkspacePaneRows";
import { TrashWallContext } from "./TrashWall";
import { PermanentDeleteConfirm } from "./PermanentDeleteConfirm";
import { PermanentDeleteBatchConfirm } from "./PermanentDeleteBatch";
import { isTrashScope } from "./trashScope";

type Library = { id: string; name: string; count: number };

export function TrashControls({
  connected,
  offline,
  scope,
  onScope,
  safeMode,
  generation,
  revision,
  onMessage,
  loaded,
}: {
  connected: WorkspaceDirectory[];
  offline: number;
  scope: WorkspaceScope;
  onScope: (scope: WorkspaceScope) => void;
  safeMode: boolean;
  generation: string;
  revision: string;
  onMessage?: (message: string) => void;
  loaded: boolean;
}) {
  const { t } = useTranslation("library", { keyPrefix: "trash" });
  const { host, remove } = useContext(TrashWallContext);
  const [emptying, setEmptying] = useState<Library[] | null>(null);
  const close = () => setEmptying(null);
  const names = libraryDisplayNames(connected.map((p) => p.registration.library));
  const libraries = connected.map(({ registration: { library }, sidebar }) => ({
    id: library.id,
    name: names.get(library.id)!,
    count: sidebar!.trash,
  }));
  const total = libraries.reduce((n, l) => n + l.count, 0);
  const nonempty = libraries.filter((l) => l.count > 0);
  const current = isTrashScope(scope);
  const filter = scope.kind === "library" ? scope.libraryId : "";
  const targets = nonempty.filter((l) => !filter || l.id === filter);
  const view = JSON.stringify([generation, scope]);
  const common = {
    safeMode,
    onCancel: close,
    onDone: close,
    onError: (message: string) => onMessage?.(message),
    removeFromWall: current ? remove : undefined,
  };
  return (
    <>
      <div className="side-foot">
        <TrashRow
          count={loaded ? total : undefined}
          current={current}
          disabled={!connected.length}
          onClick={() => onScope({ kind: "trash" })}
          menu={
            <MenuItem
              icon={<Trash size={14} trigger="parent" strokeWidth={1.75} />}
              danger
              disabled={!total}
              onClick={() => setEmptying(nonempty)}
            >
              {t("empty")}
            </MenuItem>
          }
        />
      </div>
      {current &&
        host &&
        createPortal(
          <div className="trash-bar">
            {libraries.length > 1 ? (
              <Select
                fit
                label={t("title")}
                value={filter}
                options={[
                  { value: "", label: t("all") },
                  ...libraries.map((l) => ({
                    value: l.id,
                    label: t("libraryCount", { name: l.name, count: l.count }),
                  })),
                ]}
                onChange={(libraryId) =>
                  onScope(libraryId ? { kind: "library", libraryId, scope: { kind: "trash" } } : { kind: "trash" })
                }
              />
            ) : (
              <span>{t("title")}</span>
            )}
            {offline > 0 && <span className="k-label">{t("offline", { count: offline })}</span>}
            <button
              type="button"
              className="k-btn is-quiet is-danger"
              disabled={!targets.length}
              onClick={() => setEmptying(targets)}
            >
              <span className="k-label">{i18n.t("wall:purge.emptyTrash")}</span>
            </button>
          </div>,
          host,
        )}
      {emptying &&
        (emptying.length === 1 ? (
          <PermanentDeleteConfirm
            {...common}
            libraryId={emptying[0].id}
            ids={[]}
            emptyTrash={{ libraryName: emptying[0].name, view, revision }}
          />
        ) : (
          <PermanentDeleteBatchConfirm
            {...common}
            targets={[]}
            emptyTrash={{ libraries: emptying, view, revision }}
            libraryName={(id) => emptying.find((l) => l.id === id)?.name ?? id}
            selectionIsCurrent={() => true}
          />
        ))}
    </>
  );
}
