# Markdown

Write for the plain-text editor first.
Use [this skill’s source](../SKILL.md) as the primary example of list structure and prose line breaks.

The general conventions below apply to all Markdown.
Here, “human-facing” means written for a human contributor to the repository.
See [Docs for human contributors](#docs-for-human-contributors).
Published product docs serve a different audience.

## Structure and emphasis

- Make the list easy to skim by reading just the parent bullets.
  - Where a brief title helps readers find a topic, use a plain phrase like “Framework defaults” and nest the guidance beneath it.
  - If the rule already makes a good title, use it directly: “Move code before rewriting it.”
  - Use an indented list for examples, reasons, or exceptions that belong under one main point.
  - Leave a blank line between groups so readers can scan the parent bullets.
  - Use a heading when a topic needs several groups of its own.

- Keep short lists of peers flat.
  - A list of reference links needs neither labels nor nested bullets.

- Put links where readers need them.
  - Use inline `[label](URL)` links rather than collecting link definitions at the bottom of the file.
  - If a link interrupts the paragraph, give it a short bullet beside the step or concept it explains.

- Prefer lists over tables so readers can scan without a preview.

- Use plain text by default. Let spacing and nesting show the hierarchy.
  - When a distinction needs emphasis, capitalize the key word or short phrase first.
  - Consider bold only if capitals would make the passage harder to read.

- Prefer a plain hyphen (`-`) over an em dash in prose.

## Source lines

- Keep a sentence together by default.
  - Two short sentences may share a line when they express one thought, such as a rule followed by a brief example.
  - Start a new line when the thought changes, even if there is room left.

- Treat 132 characters as a GUIDELINE, not a limit or a width to fill.
  - If you split a sentence, break after punctuation at a natural pause.
  - If there is no such pause, keep the longer line. Uneven line lengths are fine.

## Editing existing prose

- A formatting pass is not a rewrite.
  - Change spacing, line breaks, and nesting. Keep the author's wording, titles, examples, and order unless asked to change them.
  - When removing emphasis, remove the markup, not the words. `**Simplicity > Complexity**` becomes `Simplicity > Complexity`.

- When asked to restructure, reuse the author's language first.
  - Promote an existing title or phrase before inventing one.
  - If a wording change would improve the text but falls outside the request, suggest it separately.

- Check fidelity against the version before the pass.
  - For formatting alone, compare the prose after accounting for the intended whitespace and markup changes.
  - For an editorial pass, review additions and deletions side by side for lost details, changed scope, or shifts in tone.
  - Before replacing a guideline, identify each decision the original helps the reader make.
    After the edit, point to the wording that still supports each decision.
  - When new guidance adds a criterion, keep the existing criteria. If you intend to retire one, say which one and why.

## After editing Markdown

- Run [the width check](../scripts/check-markdown-width.py) with Python 3 on the Markdown files you touched.
  - Pass each file path as a separate argument.
  - It reports lines over 132 as `path:line: length` for review, not as errors.

- Read the changed prose in source form even if nothing was flagged.
  - Keep natural breaks and rejoin lines split just to fit a width.

## Docs for human contributors

- Create documentation when there's a reader decision the code doesn't settle.
  - Start with the shortest working setup and everyday commands in the README. Link to deeper guidance as it earns its place.
  - Update an existing topic before adding one. Prefer a link to working code over another copy that can drift.
  - Keep current guidance separate from historical rationale. Leave accurate docs alone.

- Organize around the reader’s purpose.
  - What do contributors usually do with this part of the project? Using it and modifying it are often different jobs.
  - Orient newcomers, distinguish one-time setup from routine use, and give space to tasks in proportion to their frequency.
    Include a rare exception when missing it would be costly; put the warning beside the decision it affects.
  - Scope a directory README to what that directory owns. For config, map the settings people look up to the files and effects.
    For a tool, show how to set it up and use it. Mention alternatives without turning each README into the other's manual.
  - Select what belongs before polishing it. Omit rarely used maintenance procedures unless leaving them out risks a costly mistake.

- Make the reader’s job shorter, not just the page.
  - Keep sections and paragraphs brief, but let the page stand on its own for the task it promises.
  - Keep details together when seeing them side by side helps someone understand, decide, or act.
  - Avoid a wall of text. Start a new paragraph when the thought changes and a new section when the reader’s question changes.

- Give the reader enough context to act with confidence.
  - Use terms they already know. Explain an unfamiliar term or constraint where it first affects their choice.
  - Keep details that change what they should do or how they can tell it worked.
  - When a task spans several tools or services, trace one familiar action through them if the reader needs that context.
    Before listing files or commands, show what each part does and where the paths differ so readers can choose the right one.
  - When documenting an option, ask who uses it and for what task.
    If you can explain what it does but can’t find a concrete use, flag it for review rather than inventing a reason to keep it.

- Let the reader choose when to go deeper.
  - Link out for a different task or more depth, not merely because the same information exists elsewhere.
  - Keep links in a contributor procedure human-facing. Replace links to agent notes with the decisions or safeguards needed here.
    An index whose purpose is to help people browse agent docs is an exception.
  - Name what the link helps them answer so they can decide whether to follow it.

- Choose the format for how the reader will use it.
  - For shell procedures, prefer a `bash` block in execution order. Put short `#` comments above the command so its line copies cleanly.
  - Leave a blank line between commands by default. Keep commands together when they form a single step.
  - Use bullets for choices and peer facts. Use a paragraph when the relationship between ideas matters more than the list.

- Review from findings, not from a fresh draft.
  - First read the existing page without rewriting it. List the reader problems you can demonstrate in the original.
    “The reader could also do it another way” is not a finding.
  - Edit only the passages implicated by those findings. If every candidate change is a preference, report no edits.

- Match the scope of an edit to the reader’s difficulty.
  - Scan the page as a newcomer: can you recognize your task, tell what applies, and find what you can skip?
  - Preserve what already works. A map, example, or sequence of commands can lose its value when split up or replaced by links.
  - Correct a stale instruction where it stands. If the reader has to piece a task together across sections, regroup it around that task.
  - Before reorganizing, try finding and following the task in the existing page. Where exactly does that path break down?
    Edit at that scale: a line, a section, or the whole page. Leave independently useful sections alone.
  - Consult recent edits when intent is unclear. Treat a contributor’s deliberate selection, grouping, or omission as evidence.
    Don’t reverse it without a reader problem that outweighs the reason for it.
