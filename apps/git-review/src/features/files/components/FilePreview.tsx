/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
export function FilePreview() {
    return (
        <div
            data-js-file-preview
            class="flex min-w-0 flex-1 flex-col group-data-[view=tree]:hidden"
        >
            <div
                data-js-file-preview-path
                class="max-h-1/5 overflow-auto bg-slate-900 px-2 py-1 break-all text-teal-200"
            >
                No files
            </div>
            <div
                id="file-content"
                data-js-file-preview-content
                data-wrap="true"
                class="group/preview flex-1 overflow-auto overscroll-contain [tab-size:2]"
            ></div>
        </div>
    );
}
