/** @jsxRuntime classic */
/** @jsx Html.createElement */
import { Html } from "@elysia/html";
interface BaseLayoutProps {
    title: string;
    children?: JSX.Element | JSX.Element[];
}

export function BaseLayout(props: BaseLayoutProps) {
    return (
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <meta
                    name="viewport"
                    content="width=device-width, initial-scale=1, viewport-fit=cover"
                />
                <script defer src="/public/htmx.min.js"></script>
                <link rel="stylesheet" href="/public/styles.css" />
                <script defer src="/public/index.js"></script>
                <title>{Html.escapeHtml(props.title)}</title>
            </head>
            <body class="flex h-dvh flex-col overflow-hidden bg-slate-950 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] font-mono text-xs text-slate-200 scheme-dark">
                {props.children}
            </body>
        </html>
    );
}
