/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { blockKinds, type FileDiff, type Block } from "../diff";
import { DiffBlock } from "./DiffBlock";
import { SplitDiffTemplates } from "./SplitDiffTemplates";

export function DiffViewer({
    files,
    emptyMessage,
}: {
    files: FileDiff[];
    emptyMessage: string;
}) {
    const first = files[0];
    // JSON is inert even when a patch contains a literal closing script tag.
    const data = JSON.stringify(files).replaceAll("<", "\\u003c");
    return (
        <div
            data-js-diff-viewer
            class="flex min-w-0 flex-1 flex-col group-data-[view=tree]:hidden"
        >
            <div
                data-js-diff-viewer-path
                class="max-h-1/5 overflow-auto bg-slate-900 px-2 py-1 break-all text-teal-200"
            >
                {Html.escapeHtml(first?.path ?? emptyMessage)}
            </div>
            <div
                data-js-diff-viewer-patch
                data-wrap="true"
                class="group/patch flex-1 overflow-auto overscroll-contain [tab-size:2]"
            >
                {first?.sections.map((section) => (
                    <Section heading={section.label} blocks={section.blocks} />
                ))}
            </div>
            <template data-js-diff-viewer-section>
                <Section />
            </template>
            <template data-js-diff-viewer-split-section>
                <Section split />
            </template>
            <SplitDiffTemplates />
            {blockKinds.map((kind) => (
                <template data-js-diff-viewer-block={kind}>
                    <DiffBlock kind={kind} />
                </template>
            ))}
            <script type="application/json" data-js-diff-viewer-files>
                {data}
            </script>
        </div>
    );
}

function Section({
    heading = "",
    blocks = [],
    split = false,
}: {
    heading?: string;
    blocks?: Block[];
    split?: boolean;
}) {
    return (
        <section>
            <h2
                data-js-diff-viewer-heading
                class="sticky left-0 px-1.5 py-1 wrap-anywhere text-slate-400"
            >
                {Html.escapeHtml(heading)}
            </h2>
            {split ? (
                <div data-js-diff-viewer-lines></div>
            ) : (
                <pre
                    data-js-diff-viewer-lines
                    class="w-max min-w-full whitespace-pre group-data-[wrap=true]/patch:w-full group-data-[wrap=true]/patch:wrap-anywhere group-data-[wrap=true]/patch:whitespace-pre-wrap"
                >
                    {blocks.map((block) => (
                        <DiffBlock kind={block.kind} text={block.text} />
                    ))}
                </pre>
            )}
        </section>
    );
}
