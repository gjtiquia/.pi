# Updating Matt's skills

Source: [Matt Pocock's skills](https://github.com/mattpocock/skills).
Keep reusable tools such as grilling and handoff installed. Project workflows are for consultation only.

## Installed skills

[Matt index](matt-index/SKILL.md) is local. Preserve its automatic discovery and these local choices on sync:

- Advertise code review, codebase design, grilling, handoff and writing for agents. Keep descriptions concise.
- Hide individual skills linked from the index, including domain modeling, prototype, research and TDD.
- Keep `matt-grill-me` manual and outside the index.

For each upstream skill, compare its `upstream-path` at its recorded `upstream-commit` with the new revision.
Stay close to upstream. Adapt only for Pi compatibility or an established personal preference.
Update the commit in `SKILL.md` after applying the changes.
Check that references still resolve before running `/reload`.

Keep Pi invocation and delegation rules and legacy project glossary support.
Review only committed PR changes when the user explicitly requests a PR review.

## Passive references

Snapshot: `6634aff3416b6cd9cc6ac825ab68349096ff35eb`. Paths below start in upstream `skills/engineering/`.

- [Workflow library](matt-workflow/README.md): refresh each existing `matt-workflow/references/<name>/` from `<name>/`.
  Preserve supporting files. Rename each `SKILL.md` to `REFERENCE.md` so Pi cannot discover a command.
- [Retro](personal-retro/references/matt-retro.md): copy `retro/SKILL.md` unchanged to `personal-retro/references/matt-retro.md`.
  Propose changes to the personal retrospective separately.

Refresh the upstream root license in `matt-workflow/LICENSE` and `personal-retro/references/LICENSE-matt`.
Update the snapshot after comparison. Verify that neither library entries nor `matt-retro` register as commands.
