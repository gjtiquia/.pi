/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import { collectSnapshotAsync } from "../snapshot";
import { buildTree } from "../file-tree";
import { prepareDiff } from "../diff";
import { Toolbar } from "./Toolbar";
import { NavigationBar } from "./NavigationBar";
import { FileTree } from "./FileTree";
import { DiffViewer } from "./DiffViewer";

interface Props {
    root: string;
    ignoreWhitespace?: boolean;
}

export async function ReviewSnapshot({
    root,
    ignoreWhitespace = false,
}: Props) {
    const snapshot = await collectSnapshotAsync(root, ignoreWhitespace);
    const { entries, orderedFiles } = buildTree(snapshot.files);
    const files = orderedFiles.map(prepareDiff);

    return (
        <div data-js-review-navigation class="flex min-h-0 flex-1 flex-col">
            <Toolbar
                branch={snapshot.branch}
                count={files.length}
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
                <FileTree entries={entries} />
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
                <DiffViewer files={files} />
            </main>
            <NavigationBar />
        </div>
    );
}
