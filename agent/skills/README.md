# Skills

The `personal-*` skills are my cookbook. They record how I choose to work.
The `matt-*` and `pstack-*` collections are reference books. I can borrow an idea without adopting the author's workflow.
Utility skills such as `github-cli` explain how to use a particular tool.

## Choosing what to load

- Automatic: Pi advertises the name, description and path. Keep triggers specific to work I want the agent to recognize.
- Indexed: set `disable-model-invocation: true` and link it from [Matt](matt-index/SKILL.md) or [Pstack](pstack-index/SKILL.md).
  Pi advertises the index. The agent can read the matching guide, or I can invoke it directly with `/skill:name`.
- Manual: use the same flag without an index entry. I invoke `matt-grill-me` and `pstack-automate-me` myself.
- Passive: use ordinary reference files, not `SKILL.md`. [Matt's workflows](matt-workflow/README.md) have no Pi commands.

Indexes help locate a guide. They don’t authorize extra work or turn advice into policy.
For example, [Pstack principles](pstack-principles/SKILL.md) is advertised, but its individual essays are passive references.

## Passing work on

Use [personal-handoff](personal-handoff/SKILL.md) to continue in a fresh session, transfer work or leave durable guidance.
It uses [personal-coldread](personal-coldread/SKILL.md) to test what a fresh recipient can do without the conversation.
You can also coldread a README, spec, skill or repository on its own.

## Adding to the cookbook

Start with something that happened. Use [personal-retro](personal-retro/SKILL.md) to ask what would make the next run easier.
A better name, default or check may solve the problem without another rule.
Keep project-specific decisions in the project.

If a lesson belongs across projects, compare it with [personal coding conventions](personal-coding-conventions/SKILL.md).
Show the example and tradeoff, then ask before adding it. A reference book alone is not a reason to change the cookbook.

## Updating references

Follow the [Matt](MATT-SKILLS.md) and [Pstack](PSTACK-SKILLS.md) sync notes.
Updating a source never updates a personal decision automatically.
