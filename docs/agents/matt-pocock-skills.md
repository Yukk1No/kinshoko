# Matt Pocock skills

Kinshoko copies the 27 skills in the [upstream plugin manifest](https://github.com/mattpocock/skills/blob/d1478fcb140db0b93c0c8df17bcfd311844749d0/.claude-plugin/plugin.json) at [v1.3.2](https://github.com/mattpocock/skills/releases/tag/v1.3.2), commit `d1478fcb140db0b93c0c8df17bcfd311844749d0`. [PR #116](https://github.com/Yukk1No/kinshoko/pull/116) established this distribution from v1.3.1. The upstream MIT license is copied alongside the skills as `LICENSE-mattpocock-skills`.

For an update, use the latest stable upstream release tag and record its commit here. Read the `skills` array in that tag's `.claude-plugin/plugin.json`. Copy each listed directory in full, including `agents/openai.yaml` and any reference files or scripts, flattening the upstream category into `.agents/skills/`. Make the same copy under `.claude/skills/` and run `node scripts/check-skills-sync.mjs` after staging. Review any removed or renamed entries against Kinshoko's references before dropping them.

The Matt Pocock files are tracked directly in Git. `skills-lock.json` holds the entries managed by the skills installer. Kinshoko's tracker operations, triage labels and domain layout live in [issue-tracker.md](issue-tracker.md), [triage-labels.md](triage-labels.md) and [domain.md](domain.md). Carry forward those project decisions when comparing against the upstream setup templates.

Both copies patch `wizard/template.sh` to keep `.env` values readable by dotenv and Bash. The template uses double quotes for values with an apostrophe when both readers can preserve the literal value. If it cannot safely write a value for both readers, it reports the key and leaves the file intact. Recheck this patch against future releases.
