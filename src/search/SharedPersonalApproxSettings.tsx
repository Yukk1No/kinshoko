import { useState } from "react";
import type { CatalogApproxEdit } from "../bindings/CatalogApproxEdit";
import { editSharedApprox, isLensChanged } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { approxKey, sharedPersonalApproxMirror } from "../state/search";
import { libraryPathHint } from "../library/library-path";
import { useSettingsLens } from "../settings/useSettingsLens";
import { TagMarks, tagName } from "./SearchBox";
import { useUiLang } from "../i18n";
import { i18n } from "../i18n/instance";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";
import { EmptyState } from "../ui/EmptyState";

const relationName = (relation: string) =>
  i18n.t(relation === "similar" ? "tagSettings:approx.similar" : "tagSettings:approx.notSimilar");

/** Same formal settings structure, with stable shared identities and source-aware conflict choices. */
export function SharedPersonalApproxSettings({ onError }: { onError: (error: unknown) => void }) {
  const [pending, setPending] = useState<string | null>(null);
  const lang = useUiLang();
  const { t } = useTranslation("tagSettings", { keyPrefix: "approx" });
  const lens = useSettingsLens(onError);
  const safe = lens.safe;
  const key = approxKey(lang, safe ?? true, lens.safeGeneration, lens.revision);
  const found = useBackendMirror(sharedPersonalApproxMirror, key, lens.ready);
  const view = lens.ready ? found.value : null;
  useMirrorErrorReport(found.error, onError, isLensChanged);

  const edit = async (action: CatalogApproxEdit) => {
    if (safe === null) return;
    setPending(key);
    try {
      await editSharedApprox(action, safe);
      sharedPersonalApproxMirror.invalidate(key);
    } catch (error) {
      onError(error);
    } finally {
      setPending((value) => (value === key ? null : value));
    }
  };
  const busy = pending === key;
  return (
    <section aria-label={t("label")} aria-busy={busy}>
      {view === null ? (
        <p className="k-description is-spaced" role="status">
          {t("loading")}
        </p>
      ) : (
        <>
          {view.entries.length === 0 ? (
            <EmptyState size="list" spaced title={t("empty")} />
          ) : (
            <table className="settings-approx" aria-label={t("table")}>
              <tbody>
                {view.entries.map((entry) => (
                  <tr key={`${entry.a.id}/${entry.b.id}`}>
                    <td>
                      {tagName(entry.a)}
                      <TagMarks tag={entry.a} />
                      {t("pairSeparator")}
                      {tagName(entry.b)}
                      <TagMarks tag={entry.b} />
                    </td>
                    <td>{relationName(entry.relation)}</td>
                    <td>
                      <button
                        type="button"
                        className="k-btn is-sm is-quiet"
                        disabled={busy}
                        onClick={() => void edit({ kind: "remove", a: entry.a.id, b: entry.b.id })}
                      >
                        <span className="k-label">{t("remove")}</span>
                      </button>
                    </td>
                    {!!entry.sources.length && (
                      <td>
                        {t("from")}
                        {entry.sources.map((source) => (
                          <Tip key={source.libraryId} label={source.libraryRoot}>
                            <span>
                              {t("source", {
                                name: source.libraryName,
                                path: libraryPathHint(
                                  source.libraryRoot,
                                  entry.sources.map((item) => item.libraryRoot),
                                ),
                              })}
                            </span>
                          </Tip>
                        ))}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view.conflicts.map((conflict) => (
            <div
              role="group"
              aria-label={t("conflict")}
              className="k-approx-conflict"
              key={`${conflict.a.id}/${conflict.b.id}`}
            >
              <h3>{t("pair", { a: tagName(conflict.a), b: tagName(conflict.b) })}</h3>
              <p className="k-description is-spaced">
                {conflict.current === null
                  ? t("undecided")
                  : t("current", { relation: relationName(conflict.current) })}
              </p>
              <ul>
                {conflict.sources.map((source, index) => (
                  <Tip key={`${source.libraryId}/${index}`} label={source.libraryRoot}>
                    <li>
                      {t("sourceRelation", {
                        name: source.libraryName,
                        path: libraryPathHint(
                          source.libraryRoot,
                          conflict.sources.map((item) => item.libraryRoot),
                        ),
                        relation: relationName(source.relation),
                      })}
                    </li>
                  </Tip>
                ))}
              </ul>
              <div className="k-set-inline">
                {(
                  [
                    { relation: "similar", name: t("similar") },
                    { relation: "notSimilar", name: t("notSimilar") },
                    { relation: null, name: t("keep") },
                  ] as const
                ).map((choice) => (
                  <button
                    key={choice.name}
                    type="button"
                    className="k-btn is-sm"
                    disabled={busy}
                    onClick={() =>
                      void edit({
                        kind: "resolveConflict",
                        a: conflict.a.id,
                        b: conflict.b.id,
                        revision: view.revision,
                        relation: choice.relation,
                      })
                    }
                  >
                    <span className="k-label">{choice.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
