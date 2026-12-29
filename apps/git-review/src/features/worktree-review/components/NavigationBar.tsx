/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import {
    ArrowDown,
    ArrowUp,
    Columns2,
    FolderTree,
    PanelLeft,
    PanelRight,
} from "lucide";
import { Icon } from "../../../pages/components/Icon";

const button =
    "grid h-14 w-[min(15vw,4rem)] cursor-pointer touch-manipulation place-items-center text-slate-300 active:bg-teal-950 aria-pressed:bg-teal-950 aria-pressed:text-teal-300 disabled:opacity-40";
export function NavigationBar() {
    return (
        <footer class="flex justify-between border-t border-slate-700">
            <div role="group" aria-label="Layout" class="flex">
                <button
                    class={button}
                    data-js-review-navigation-view="tree"
                    aria-label="Tree only"
                    aria-pressed="false"
                >
                    <Icon paths={PanelLeft} />
                </button>
                <button
                    class={button}
                    data-js-review-navigation-view="split"
                    aria-label="Split view"
                    aria-pressed="true"
                >
                    <Icon paths={Columns2} />
                </button>
                <button
                    class={button}
                    data-js-review-navigation-view="diff"
                    aria-label="Diff only"
                    aria-pressed="false"
                >
                    <Icon paths={PanelRight} />
                </button>
            </div>
            <div role="group" aria-label="Tree navigation" class="flex">
                <button
                    class={button}
                    data-js-review-navigation-prev
                    aria-label="Previous entry"
                >
                    <Icon paths={ArrowUp} />
                </button>
                <button
                    class={button}
                    data-js-review-navigation-next
                    aria-label="Next entry"
                >
                    <Icon paths={ArrowDown} />
                </button>
                <button
                    class={button}
                    data-js-review-navigation-fold
                    aria-label="Toggle directory or collapse parent"
                >
                    <Icon paths={FolderTree} />
                </button>
            </div>
        </footer>
    );
}
