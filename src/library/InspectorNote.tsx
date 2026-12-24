import { type KeyboardEvent, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { StickyNote } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { ImageNote } from "../bindings/ImageNote";
import { escapeKey } from "../keymap/escape";
import { keymapRegistry } from "../keymap/registry";
import { AlertDialog } from "../ui/DialogShell";
import { ScrollArea } from "../ui/ScrollArea";
import { Tip } from "../ui/Tip";
import { doubleClickSettings, isSecondPress, type Press } from "../wall/core/doubleClick";
import { type createInspectorNoteDrafts, hasNoteToSave, type NoteEdit } from "./inspectorNoteDrafts";

function preventHeldEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

export function InspectorNote({
  target,
  note,
  drafts,
  commit,
  leaving,
}: {
  target: string;
  note: ImageNote;
  drafts: ReturnType<typeof createInspectorNoteDrafts>;
  commit: (edit: NoteEdit) => Promise<boolean>;
  leaving: boolean;
}) {
  const { t } = useTranslation("inspector");
  const { manual, sources } = note;
  const saved = manual ?? sources.map((source) => source.text).join("\n");
  const snapshot = useCallback(() => drafts.snapshot(target), [drafts, target]);
  const state = useSyncExternalStore(drafts.subscribe, snapshot);
  const section = useRef<HTMLElement>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const [preedit, setPreedit] = useState<string | null>(null);
  const [discardRequest, setDiscardRequest] = useState<{
    target: string;
    draft: NonNullable<typeof state.draft>;
    pointer: Press | null;
  } | null>(null);
  const cancelDiscard = useRef<HTMLButtonElement>(null);
  const composition = useRef<{ saveAfterEnd: "blur" | "leave" | null } | null>(null);
  const saveOnLeave = useCallback(() => drafts.save(target, true, commitRef.current), [drafts, target]);
  useEffect(() => {
    if (!leaving) return;
    if (composition.current) composition.current.saveAfterEnd ??= "leave";
    else saveOnLeave();
  }, [leaving, saveOnLeave]);
  // 卸载时只提交已经结束选字的内容。
  useEffect(() => saveOnLeave, [saveOnLeave]);

  const { draft } = state;
  const dirty = draft !== null;
  const canSave = hasNoteToSave(state);
  const canDiscard = dirty && state.pending === null;
  const latest = state.queued ?? state.pending;
  if (
    discardRequest &&
    (leaving || !canDiscard || preedit !== null || discardRequest.target !== target || discardRequest.draft !== draft)
  ) {
    setDiscardRequest(null);
  }

  const discard = () => {
    drafts.discard(target);
    setDiscardRequest(null);
    requestAnimationFrame(() => section.current?.querySelector("textarea")?.focus());
  };
  const onDiscardDialogKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (escapeKey(event)) setDiscardRequest(null);
    preventHeldEnter(event);
  };

  return (
    <section className="insp-sec k-note" ref={section}>
      <label className="selection-note-field">
        {/* 自己写的备注一眼就看得出是备注，标题只给读屏；来自来源的要写明。 */}
        <span className={manual === null && sources.length > 0 ? "insp-h" : "insp-h sr-only"}>
          <StickyNote size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
          {manual === null && sources.length > 0 ? t("note.fromSource") : t("note.title")}
        </span>
        <ScrollArea className="insp-note-area">
          <textarea
            aria-label={t("note.title")}
            placeholder={t("note.placeholder")}
            value={preedit ?? state.draft?.text ?? saved}
            rows={3}
            onCompositionStart={(e) => {
              composition.current = { saveAfterEnd: null };
              setPreedit(e.currentTarget.value);
            }}
            onCompositionEnd={(e) => {
              const saveAfterEnd = composition.current?.saveAfterEnd;
              composition.current = null;
              drafts.change(target, e.currentTarget.value, saved);
              setPreedit(null);
              if (saveAfterEnd) drafts.save(target, saveAfterEnd === "leave", commit);
            }}
            onChange={(e) => {
              if (composition.current) setPreedit(e.currentTarget.value);
              else drafts.change(target, e.currentTarget.value, saved);
            }}
            onKeyDown={(e) => {
              if (keymapRegistry.matches("inspector.saveNote", e.nativeEvent)) {
                e.preventDefault();
                drafts.save(target, false, commit);
              }
            }}
            onBlur={(e) => {
              if (discardRequest) return;
              if (e.relatedTarget instanceof Node && section.current?.contains(e.relatedTarget)) return;
              if (composition.current) composition.current.saveAfterEnd = "blur";
              else drafts.save(target, false, commit);
            }}
          />
        </ScrollArea>
      </label>
      {(dirty || manual !== null) && (
        // 没有未保存的修改时，“改回来源备注”只在编辑时出现（样式按 `data-dirty` 与焦点决定）。
        <div className="selection-actions k-note-acts" data-dirty={dirty || undefined}>
          {dirty && (
            <button
              type="button"
              className="k-btn is-sm is-quiet"
              aria-label={t("note.saveLabel")}
              disabled={!canSave || preedit !== null}
              onClick={() => drafts.save(target, false, commit)}
            >
              <span className="k-label">{t("note.save")}</span>
            </button>
          )}
          {canDiscard && (
            <button
              type="button"
              className="k-btn is-sm is-quiet"
              disabled={preedit !== null}
              onKeyDown={preventHeldEnter}
              onClick={(e) => {
                if (!draft || leaving) return;
                if (draft.text === saved) {
                  discard();
                  return;
                }
                const pointer = e.detail > 0 ? { at: e.timeStamp, x: e.clientX, y: e.clientY } : null;
                setDiscardRequest({ target, draft, pointer });
              }}
            >
              <span className="k-label">{t("note.discard")}</span>
            </button>
          )}
          {manual !== null && (
            <Tip label={sources.length ? t("note.revertTitle") : t("note.revertEmptyTitle")}>
              <button
                type="button"
                className="k-btn is-sm is-quiet selection-revert-note"
                aria-label={t("note.revertLabel")}
                disabled={preedit !== null || (latest?.edit.kind === "revertNote" && latest.draft === state.draft)}
                onClick={() => drafts.revert(target, commit)}
              >
                <span className="k-label">{t("note.revert")}</span>
              </button>
            </Tip>
          )}
        </div>
      )}
      {discardRequest && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setDiscardRequest(null);
          }}
          title={t("note.discard")}
          description={t("note.discardDescription")}
          cancelRef={cancelDiscard}
          footer={
            <>
              <span className="k-grow" />
              <button
                ref={cancelDiscard}
                type="button"
                className="k-btn"
                onClick={() => setDiscardRequest(null)}
                onKeyDown={onDiscardDialogKey}
              >
                <span className="k-label">{t("note.discardCancel")}</span>
              </button>
              <button
                type="button"
                className="k-btn is-danger"
                onKeyDown={onDiscardDialogKey}
                onClick={(e) => {
                  const { pointer } = discardRequest;
                  // 对话框可能盖住触发按钮，换了元素也按系统的双击间隔和范围判断。
                  const repeatedPointer =
                    pointer !== null &&
                    e.detail > 0 &&
                    isSecondPress(
                      pointer,
                      { at: e.timeStamp, x: e.clientX, y: e.clientY },
                      doubleClickSettings(),
                      window.devicePixelRatio,
                    );
                  if (repeatedPointer || e.detail > 1 || snapshot().draft !== discardRequest.draft) return;
                  discard();
                }}
              >
                <span className="k-label">{t("note.discard")}</span>
              </button>
            </>
          }
        />
      )}
    </section>
  );
}
