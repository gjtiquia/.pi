/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { blockKinds } from "../diff";
import { DiffBlock } from "./DiffBlock";

export function SplitDiffTemplates() {
    return (
        <div hidden>
            <template data-js-diff-viewer-split>
                <div>
                    <div class="sticky top-0 z-10 grid grid-cols-2 divide-x divide-slate-700 bg-slate-900 text-slate-300">
                        <div class="px-1.5 py-1">Before</div>
                        <div class="px-1.5 py-1">After</div>
                    </div>
                    <div data-js-diff-viewer-split-sections></div>
                </div>
            </template>
            <template data-js-diff-viewer-split-row>
                <div class="grid grid-cols-2 divide-x divide-slate-700">
                    <div data-js-diff-viewer-before class="flex min-w-0"></div>
                    <div data-js-diff-viewer-after class="flex min-w-0"></div>
                </div>
            </template>
            {blockKinds.map((kind) => (
                <template data-js-diff-viewer-split-block={kind}>
                    <DiffBlock kind={kind} split />
                </template>
            ))}
        </div>
    );
}
