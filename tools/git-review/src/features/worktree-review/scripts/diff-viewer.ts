import {
    alignDiffBlocks,
    blockKinds,
    type Block,
    type FileDiff,
    type DiffSection,
} from "../diff";
import type { Selection } from "./collapsible-tree";

export interface ReadingPosition {
    path: string;
    text: string;
    left: number;
    top: number;
}

export function initDiffViewer(root: HTMLElement) {
    const path = root.querySelector<HTMLElement>("[data-js-diff-viewer-path]")!;
    const patch = root.querySelector<HTMLElement>(
        "[data-js-diff-viewer-patch]",
    )!;
    const data = root.querySelector<HTMLScriptElement>(
        "[data-js-diff-viewer-files]",
    )!;
    const files: FileDiff[] = JSON.parse(data.textContent!);
    data.remove();

    const sectionTemplate = getTemplate("[data-js-diff-viewer-section]");
    const splitTemplate = getTemplate("[data-js-diff-viewer-split]");
    const splitSectionTemplate = getTemplate(
        "[data-js-diff-viewer-split-section]",
    );
    const splitRowTemplate = getTemplate("[data-js-diff-viewer-split-row]");
    const blockTemplates = new Map(
        blockKinds.map((kind) => [
            kind,
            getTemplate(`[data-js-diff-viewer-block=${kind}]`),
        ]),
    );
    const splitBlockTemplates = new Map(
        blockKinds.map((kind) => [
            kind,
            getTemplate(`[data-js-diff-viewer-split-block=${kind}]`),
        ]),
    );

    // The server already rendered the first file in unified mode.
    let isSideBySide = false;
    let active: Selection | undefined = files.length
        ? { path: files[0]!.path, start: 0, count: 1, directory: false }
        : undefined;

    function getTemplate(selector: string) {
        return root.querySelector<HTMLTemplateElement>(`template${selector}`)!;
    }

    function cloneTemplate(template: HTMLTemplateElement) {
        return template.content.cloneNode(true) as DocumentFragment;
    }

    function createBlock(block: Block) {
        const templates = isSideBySide ? splitBlockTemplates : blockTemplates;
        const element = templates
            .get(block.kind)!
            .content.firstElementChild!.cloneNode(true);
        element.textContent = block.text;
        return element;
    }

    function createSection(heading: string, section: DiffSection) {
        const content = cloneTemplate(
            isSideBySide ? splitSectionTemplate : sectionTemplate,
        );
        content.querySelector("[data-js-diff-viewer-heading]")!.textContent =
            heading;
        const lines = content.querySelector("[data-js-diff-viewer-lines]")!;
        if (!isSideBySide) {
            for (const block of section.blocks)
                lines.append(createBlock(block));
            return content;
        }

        for (const row of alignDiffBlocks(section.blocks)) {
            if (row.kind === "wide") {
                lines.append(createBlock(row.block));
                continue;
            }

            const pair = cloneTemplate(splitRowTemplate);
            if (row.before)
                pair.querySelector("[data-js-diff-viewer-before]")!.append(
                    createBlock(row.before),
                );
            if (row.after)
                pair.querySelector("[data-js-diff-viewer-after]")!.append(
                    createBlock(row.after),
                );
            lines.append(pair);
        }
        return content;
    }

    function renderPatch(selection: Selection) {
        // One vertical scroller and one grid row per pair keep wrapped lines aligned.
        const content = isSideBySide
            ? cloneTemplate(splitTemplate)
            : document.createDocumentFragment();
        const sections = isSideBySide
            ? content.querySelector("[data-js-diff-viewer-split-sections]")!
            : content;
        for (const file of files.slice(
            selection.start,
            selection.start + selection.count,
        )) {
            for (const section of file.sections) {
                const heading = selection.directory
                    ? file.path + " · " + section.label
                    : section.label;
                sections.append(createSection(heading, section));
            }
        }
        patch.replaceChildren(content);
    }

    return {
        show(selection?: Selection) {
            if (
                !selection ||
                (active?.start === selection.start &&
                    active.path === selection.path &&
                    active.count === selection.count &&
                    active.directory === selection.directory)
            )
                return;
            active = selection;
            path.textContent = selection.path;
            path.scrollTop = 0;
            renderPatch(selection);
            patch.scrollTo(0, 0);
        },
        setWrap(enabled: boolean) {
            patch.dataset.wrap = String(enabled);
        },
        setSideBySide(enabled: boolean) {
            if (isSideBySide === enabled) return;

            isSideBySide = enabled;
            if (!active) return;

            const top = patch.scrollTop;
            renderPatch(active);
            patch.scrollTo(0, top);
        },
        save(): ReadingPosition {
            return {
                path: path.textContent!,
                text: patch.textContent!,
                left: patch.scrollLeft,
                top: patch.scrollTop,
            };
        },
        restore(position: ReadingPosition) {
            if (
                path.textContent === position.path &&
                patch.textContent === position.text
            )
                patch.scrollTo(position.left, position.top);
        },
    };
}
