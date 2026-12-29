export interface TreeState {
    path?: string;
    status?: string;
    collapsed: Set<string>;
    top: number;
    left: number;
}

export type Selection = {
    path: string;
    start: number;
    count: number;
    directory: boolean;
};

export function initCollapsibleTree(
    root: HTMLElement,
    changed: () => void,
    previous?: TreeState,
) {
    const rows = Array.from(
        root.querySelectorAll<HTMLButtonElement>(
            "[data-js-collapsible-tree-entry]",
        ),
    );
    const directories = rows.filter((row) => row.hasAttribute("aria-expanded"));
    const first = rows.find((row) => row.ariaCurrent === "true");
    let current = first;
    let visible = rows;

    function parent(row: HTMLButtonElement) {
        const index = row.dataset.parent;
        return index === undefined ? undefined : rows[Number(index)];
    }

    function select(row?: HTMLButtonElement) {
        if (!row) return;
        while (row.hidden) row = parent(row)!;
        current?.removeAttribute("aria-current");
        current = row;
        row.ariaCurrent = "true";
    }

    if (previous) {
        for (const dir of directories)
            dir.ariaExpanded = String(!previous.collapsed.has(dir.value));
        visible = updateVisibility(rows);
        const matches = rows.filter((row) => row.value === previous.path);
        select(
            matches.find((row) => row.dataset.status === previous.status) ??
                matches[0] ??
                first,
        );
        root.scrollTo(previous.left, previous.top);
    }

    function toggle(row: HTMLButtonElement) {
        row.ariaExpanded = String(row.ariaExpanded !== "true");
        visible = updateVisibility(rows);
        select(row);
        changed();
    }

    root.onclick = (event) => {
        if (!(event.target instanceof Element)) return;
        const row = event.target.closest<HTMLButtonElement>(
            "[data-js-collapsible-tree-entry]",
        );
        if (!row) return;
        if (row.hasAttribute("aria-expanded")) return toggle(row);
        select(row);
        changed();
    };

    return {
        get selection(): Selection | undefined {
            if (!current) return;
            return {
                path: current.value,
                start: Number(current.dataset.start),
                count: Number(current.dataset.count),
                directory: current.hasAttribute("aria-expanded"),
            };
        },
        get hasPrevious() {
            return !!current && current !== visible[0];
        },
        get hasNext() {
            return !!current && current !== visible.at(-1);
        },
        get canFold() {
            return (
                !!current &&
                (current.hasAttribute("aria-expanded") || !!parent(current))
            );
        },
        move(delta: number) {
            if (!current) return;
            select(visible[visible.indexOf(current) + delta]);
            changed();
        },
        edge(first: boolean) {
            select(first ? visible[0] : visible.at(-1));
            changed();
        },
        left() {
            if (!current) return;
            if (current.ariaExpanded === "true") return toggle(current);
            select(parent(current));
            changed();
        },
        right() {
            if (!current || !current.hasAttribute("aria-expanded")) return;
            if (current.ariaExpanded === "false") return toggle(current);
            select(visible[visible.indexOf(current) + 1]);
            changed();
        },
        fold() {
            if (!current) return;
            const folder = current.hasAttribute("aria-expanded")
                ? current
                : parent(current);
            if (folder) toggle(folder);
        },
        expandAll(expanded: boolean) {
            for (const dir of directories) dir.ariaExpanded = String(expanded);
            visible = updateVisibility(rows);
            select(current);
            changed();
        },
        reveal() {
            current?.scrollIntoView({ block: "nearest", inline: "nearest" });
        },
        save(): TreeState {
            return {
                path: current?.value,
                status: current?.dataset.status,
                collapsed: new Set(
                    directories
                        .filter((dir) => dir.ariaExpanded === "false")
                        .map((dir) => dir.value),
                ),
                top: root.scrollTop,
                left: root.scrollLeft,
            };
        },
    };
}

// Parents precede their children. A hidden folder retains its own expanded state.
type TreeRow = Pick<HTMLElement, "ariaExpanded" | "hidden"> & {
    dataset: { parent?: string };
};
export function updateVisibility<Row extends TreeRow>(rows: Row[]) {
    return rows.filter((row) => {
        const index = row.dataset.parent;
        const folder = index === undefined ? undefined : rows[Number(index)];
        row.hidden =
            !!folder && (folder.hidden || folder.ariaExpanded === "false");
        return !row.hidden;
    });
}
