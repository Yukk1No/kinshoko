# Kubai Icons

The interface's icons come from the `kubai-icons-react` package (line style). Icon rules for the interface are in `design/ui-system/icons.md`. This file covers the agent skill that draws icons the library does not have.

## Installing the skill

The skill is not committed: its licence (Kubai Icons License, source-available) allows sharing only exact, unmodified copies, so it is cloned at a pinned commit into a gitignored folder.

```bash
node scripts/kubai-skill.mjs                 # .claude/skills/kubai-icons, for Claude Code
node scripts/kubai-skill.mjs --agent codex   # .agents/skills/kubai-icons, for Codex
```

The script needs `git` and network access to github.com. It does nothing when the pinned commit is already installed. The skill's self-check also needs Node 18+, Chrome (set `CHROME` to its path; in cloud sessions `/opt/pw-browsers/chromium`) and `npm install esbuild` inside the skill's working folder.

## Using it

The repository's icons use the line style only. Read `styles/line/SKILL.md` in the installed folder (not the root `SKILL.md`, which defaults to the layered style) and follow its steps. Before drawing, check `styles/line/CATALOG.md`: the icon may already exist under another name.

- Draw only what `kubai-icons-react/line` lacks. Work on a copy in a scratch folder as the skill's step 3 describes; never copy `SKILL.md`, `GUIDE.md`, `PROMPT.md` or `CHANGELOG.md` into this repository.
- Pass the skill's self-check at stroke widths 1.75 and 2, and at 16 and 20 px, before using an icon.
- Export the icon as static SVG (`export.mjs --stroke 1.75 --variant outline`) and add it as a component in `src/ui/icons/`, with a comment naming the skill and the commit it was drawn with. Icons drawn with the skill belong to the project (licence section 2).

## Source and maintenance

- Package: `kubai-icons-react` (MIT), pinned in `package.json`. It is pre-1.0 and releases almost daily; read its changelog before bumping. It is at 0.31.1, approved by the maintainer on 2026-12-23 from 2x screenshots: that version redraws the whole line style, about 10% larger in the same box, with `X` and the chevrons about 30% larger (sizes in `design/ui-system/icons.md`). Before a bump, compare the icons we use; a version that redraws them needs 2x screenshots and the maintainer's approval again.
- Skill upstream: https://github.com/kubai087/kubai-icons
- Commit: in `COMMIT` at the top of `scripts/kubai-skill.mjs` (pinned 2026-12-21, the release commit of package 0.31.1).
- Licensing: `LICENSING.md` in the upstream repository. Icons and packages are MIT; the skill is source-available; the website is all rights reserved.

To update, bump the package, set `COMMIT` to the upstream commit of that release, and run the script again.
