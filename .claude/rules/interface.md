---
paths:
  - "src/**/*.tsx"
  - "src/**/*.css"
  - "src/i18n/locales/**"
  - "src-tauri/src/ui_text.rs"
---

# Interface work

This file loads when you touch interface code. The rules for what the artist sees are in `design/ui-system/`; its `README.md` has a table of which file covers what (scales and tokens for values, `components.md` for which component to use, `interaction-flows.md` for flows, `visual-and-motion.md` for transitions). Read the ones that match your change before writing it, and use the `impeccable` skill for the design pass. Before laying out a screen or a dialog, read `design/ui-system/layout-rules.md`: how to separate groups, where the main action and close go, short facts as blocks, and which component fits; the dialog shell owns its spacing, scrolling body and fixed footer, and `src/ui/dialog-shell.styles.test.ts` rejects per-dialog overrides.

Anything that scrolls (a panel, list or dropdown) goes inside `ScrollArea` (`src/ui/ScrollArea.tsx`); its rules are in `design/ui-system/scroll-area.md`. Action menus never scroll and never use `ScrollArea`. Do not style `::-webkit-scrollbar`, use `scrollbar-gutter`, or reserve width for a scroll bar, and keep content at least 16 px clear of the right edge; `src/ui/scrollArea.styles.test.ts` holds this.

Interface text: plain, everyday Chinese with neutral verbs (`design/ui-system/interface-text-rules.md`); the word for each thing is in `design/ui-system/interface-terms.md`. Failure toasts read “无法…：原因”. `src/i18n/interfaceText.guard.test.ts` catches the retired words.
