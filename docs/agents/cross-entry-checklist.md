# Cross-entry checklist

One action often has several entries: a card button, a context menu, the Dock, the inspector, the viewer, a shortcut, a settings page. A fix that lands in one of them and misses its siblings is the most common repeat bug here. Keep PRs small, and do the enumeration below before choosing the slice, so that what the slice leaves out is a decision someone wrote down.

## 1. Enumerate from both ends

- **From the entries.** Search for every place that dispatches the action: buttons, menus, Dock, drag and drop, `src/keymap/registry.ts`, tray and Rust-drawn windows, retry and undo in toasts, startup recovery.
- **From the result.** Start at the final read or write (the `#[tauri::command]`, the core function, the mirror in `src/state/`) and walk back to every caller. This finds the entries a name search misses.

Reconcile the two lists. For each entry fill in:

| Column | What to write |
| --- | --- |
| Mode | single, multi-select, page of a set, whole wall; safe mode; library offline; login expired |
| Identity | which ID it acts on (library tag or unified tag, image or work or page) and when that ID is fixed |
| Returned states | pending, empty, failed, stale, partly done, and what each one shows |
| Side effects | writes, remembered destination, broadcast, selection, focus, undo |
| Verdict | same as the shared rule, differs on purpose (reason), or gap |

Report coverage as **checked / total**, name the entries not checked, and list each intentional difference with its reason. “All entries checked” without the number does not count.

## 2. Run the same data through every entry

Use one confusing input for all entries, so that a difference in the result comes from the entry and not from the data:

- **Look-alikes:** two items with the same name and the same count, different IDs. Assert the ID that was written, not the text on screen.
- **Failure:** the same rejected read or write. An error must not read as “nothing found”, and what the artist typed stays.
- **Late reply:** the reply arrives after the dialog closed, the library changed, safe mode switched, or a newer request started.
- **Replay:** double click, a held key, retry after a partial success.

## 3. Choose the slice

- Compare **changing the shared rule** with **changing one entry**: which entries change behaviour, which tests cover them, what a revert undoes. Prefer the shared rule when the entries should agree; change one entry when only that one is wrong.
- Keep intentional differences in the caller, passed in as an argument. The shared rule does not learn which entry called it.
- Name the smallest write set, and the code path that can be deleted once the entries share a rule.
- Name the files that need a lock, and check the board and open PRs for someone already holding them. Two slices that write the same file run one after the other.
- Entries left for later go into the PR's follow-ups with what is wrong in each.

## 4. Leave something behind

When the miss was mechanical, add it to a guard that fails for a new unclassified entry and says how to fix it. A guard checks what the code does; the number of test files, CSS class names and “these files usually change together” are not evidence.

| Rule | Guard |
| --- | --- |
| Every reader of tag candidates is classified; unified pickers build their rows with `searchTagOptions` | `src/search/candidateEntries.guard.test.ts` |
| A shortcut that deletes or removes ignores a held key | `src/keymap/destructiveRepeat.guard.test.ts` |

Guards see only their own path: a Delete key handled outside `src/keymap/registry.ts` or candidates read without the hooks still need the enumeration above.

## Dispatch template

Copy this into the task or issue, and fill it in before the work starts.

```markdown
Goal: <what the artist can do afterwards, one sentence>
Rule: <the one rule every entry should follow>

Entries (checked N / total M):
- [ ] <entry> — mode: … · identity: … · returned states: … · side effects: … · verdict: same | differs because … | gap
Not checked: <entry and why, or none>
Intentional differences: <entry and reason, or none>

Shared confusing data: <same name and count / same failure / late reply / replay>
Shared rule or one entry: <choice, which entries it affects, why not the other>

Write set: <files>
Path to delete: <file or function, or none>
Locks: <files; who else holds them on the board or in open PRs>
Out of scope: <gaps left for a follow-up>

Evidence: <failing test first, then the entries it passes in>
Revert: <what a revert restores; data that stays changed, or none>
```
