import { createContext } from "react";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { SafeModeScope } from "../bindings/SafeModeScope";

export type NoteEdit = Extract<ImageEdit, { kind: "setNote" | "revertNote" }>;
export type NoteVisibility = { safeMode: boolean; scope: SafeModeScope };
type Commit = (edit: NoteEdit) => Promise<boolean>;
type Draft = { text: string };
type Write = { edit: NoteEdit; draft: Draft | null; commit: Commit };

type NoteState = {
  draft: Draft | null;
  pending: Write | null;
  queued: Write | null;
  failed: boolean;
};

const EMPTY: NoteState = { draft: null, pending: null, queued: null, failed: false };

function coversDraft(write: Write, draft: Draft | null): boolean {
  return write.edit.kind === "setNote" ? write.edit.text === draft?.text : write.draft === draft;
}

export function hasNoteToSave({ draft, pending, queued }: NoteState): boolean {
  const latest = queued ?? pending;
  return draft !== null && (latest === null || !coversDraft(latest, draft));
}

/** 工作区内存里的草稿；每张图最多有一笔写入在路上，以及最后一次提交。 */
export function createInspectorNoteDrafts() {
  const entries = new Map<string, NoteState>();
  const listeners = new Set<() => void>();
  let active: { key: string; visibility: NoteVisibility } | null = null;
  const snapshot = (key: string) => entries.get(key) ?? EMPTY;

  function publish(key: string, state: NoteState) {
    if (state.draft === null && state.pending === null) entries.delete(key);
    else entries.set(key, state);
    for (const listener of listeners) listener();
  }

  async function drain(key: string, first: Write) {
    let write: Write | null = first;
    while (write !== null) {
      const ok = await write.commit(write.edit);
      const { draft, queued } = snapshot(key);
      publish(key, {
        draft: ok && queued === null && coversDraft(write, draft) ? null : draft,
        pending: queued,
        queued: null,
        failed: !ok,
      });
      write = queued;
    }
  }

  function submit(key: string, state: NoteState, write: Write) {
    if (state.pending !== null) {
      publish(key, { ...state, queued: write });
      return;
    }
    publish(key, { ...state, pending: write, failed: false });
    void drain(key, write);
  }

  return {
    snapshot,
    bindView(key: string, visibility: NoteVisibility) {
      const view = { key, visibility };
      active = view;
      return () => {
        if (active === view) active = null;
      };
    },
    canAccept(key: string, visibility: NoteVisibility) {
      return active?.key === key && active.visibility === visibility;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    change(key: string, text: string, saved: string) {
      const state = snapshot(key);
      if (state.draft?.text === text) return;
      const draft = text === saved && state.pending === null ? null : { text };
      if (state.draft !== draft) publish(key, { ...state, draft, failed: false });
    },
    save(key: string, automatic: boolean, commit: Commit) {
      const state = snapshot(key);
      if (state.draft === null || (automatic && state.failed) || !hasNoteToSave(state)) return;
      submit(key, state, { edit: { kind: "setNote", text: state.draft.text }, draft: state.draft, commit });
    },
    revert(key: string, commit: Commit) {
      const state = snapshot(key);
      const latest = state.queued ?? state.pending;
      if (latest?.edit.kind === "revertNote" && latest.draft === state.draft) return;
      submit(key, state, { edit: { kind: "revertNote" }, draft: state.draft, commit });
    },
    discard(key: string) {
      if (snapshot(key).pending === null) publish(key, EMPTY);
    },
  };
}

export const InspectorNoteDraftsContext = createContext<{
  drafts: ReturnType<typeof createInspectorNoteDrafts>;
  visibility: NoteVisibility;
} | null>(null);
