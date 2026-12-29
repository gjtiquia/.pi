/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
import type { IconNode } from "lucide";
export function Icon({ paths }: { paths: IconNode }) {
    return (
        <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            fill="none"
            aria-hidden="true"
        >
            {paths.map(([tag, attributes]) =>
                Html.createElement(tag, attributes),
            )}
        </svg>
    );
}
