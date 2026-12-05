---
paths:
  - "src/**/*.tsx"
  - "src/**/*.css"
  - "src/i18n/locales/**"
---

# Interface work

This file loads when you touch interface code. The rules for what the artist sees are in `design/ui-system/`; its `README.md` has a table of which file covers what (scales and tokens for values, `components.md` for which component to use, `interaction-flows.md` for flows, `visual-and-motion.md` for transitions). Read the ones that match your change before writing it, and use the `impeccable` skill for the design pass.

Interface text: plain, everyday Chinese with neutral verbs (`design/ui-system/interface-text-rules.md`); the word for each thing is in `design/ui-system/interface-terms.md`. Failure toasts read “无法…：原因”. `src/i18n/interfaceText.guard.test.ts` catches the retired words.
