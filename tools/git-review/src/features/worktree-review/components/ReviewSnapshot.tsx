/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import type { ReviewScope } from "../scope";
import type { Snapshot } from "../model";
import { CommitRange } from "../../history/components/CommitRange";
import { FilePreview } from "../../files/components/FilePreview";
import { buildTree } from "../file-tree";
import { prepareDiff } from "../diff";
import { Toolbar } from "./Toolbar";
import { NavigationBar } from "./NavigationBar";
import { FileTree } from "./FileTree";
import { DiffViewer } from "./DiffViewer";

interface Props {
    snapshot: Snapshot;
    scope?: ReviewScope;
    ignoreWhitespace?: boolean;
}

export function ReviewSnapshot({
    snapshot,
    scope = { kind: "changes" },
    ignoreWhitespace = false,
}: Props) {
    const { entries, orderedFiles } = buildTree(snapshot.files);

    return (
        <div data-js-review-navigation class="flex min-h-0 flex-1 flex-col">
            {scope.kind === "commit" ? (
                <CommitRange
                    scope={scope}
                    ignoreWhitespace={ignoreWhitespace}
                />
            ) : null}
            <Toolbar
                scope={scope}
                branch={snapshot.branch}
                count={orderedFiles.length}
                ignoreWhitespace={ignoreWhitespace}
            />
            <div
                data-js-review-refresh-error
                role="alert"
                class="bg-amber-900"
            ></div>
            <main
                data-js-review-navigation-panes
                data-view="split"
                class="group flex min-h-0 flex-1"
            >
                <FileTree entries={entries} preview={scope.kind === "files"} />
                <div
                    data-js-resizable-divider
                    role="separator"
                    aria-label="Resize panels"
                    aria-orientation="vertical"
                    class="relative hidden w-2 shrink-0 cursor-col-resize touch-none place-items-center group-data-[view=split]:grid after:absolute after:-inset-x-2 after:inset-y-0"
                >
                    <div class="absolute h-full w-px bg-slate-700"></div>
                    <div class="relative h-9 w-1 rounded-full bg-slate-500"></div>
                </div>
                {scope.kind === "files" ? (
                    <FilePreview />
                ) : (
                    <DiffViewer
                        files={orderedFiles.map(prepareDiff)}
                        emptyMessage={
                            scope.kind === "commit"
                                ? "No differences"
                                : "Working tree clean"
                        }
                    />
                )}
            </main>
            <NavigationBar />
        </div>
    );
}
