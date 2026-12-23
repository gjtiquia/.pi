# Updating Pstack

Source: [Lauren Tan's pstack](https://github.com/poteto/plugins/tree/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12/pstack).
Reference snapshot: `74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12`. Paths below start in upstream `pstack/`.

- Commands: `skills/{arena,automate-me,how,interrogate,unslop,why}` map to `pstack-<name>/`.
  Compare against each command's recorded revision. Port behavior changes to its Pi entry point and refresh supporting references.
  Preserve local discovery settings, Pi delegation, workspace boundaries and approval before changing personal skills.
- [Principles](pstack-principles/SKILL.md): copy `skills/principle-<name>/SKILL.md` unchanged to
  `pstack-principles/references/<name>.md`. Review additions and removals before changing the index.
- [Reflect](personal-retro/references/pstack-reflect.md): copy `skills/reflect/SKILL.md` unchanged to
  `personal-retro/references/pstack-reflect.md` and its sibling `references/` to `personal-retro/references/references/`.
  Discuss useful changes to the personal retrospective separately.

Keep upstream `LICENSE` in each upstream-derived Pstack directory and as `personal-retro/references/LICENSE-pstack`.
Update the snapshot and command metadata after comparison. Check links and Pi discovery before reloading.

[Pstack index](pstack-index/SKILL.md) is local. Keep it, `pstack-how` and `pstack-principles` automatically discoverable.
Hide the four skills linked from the index and keep `pstack-automate-me` manual, outside the index.
