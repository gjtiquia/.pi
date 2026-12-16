import type { FileDiff, DiffSection } from "../diff";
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

    const sectionTemplate = root.querySelector<HTMLTemplateElement>(
        "template[data-js-diff-viewer-section]",
    )!;
    const blockTemplates = new Map(
        Array.from(
            root.querySelectorAll<HTMLTemplateElement>(
                "template[data-js-diff-viewer-block]",
            ),
            (template) => [template.dataset.jsDiffViewerBlock, template],
        ),
    );

    // Template instances are passive: populate the slots, no listeners to attach.
    function createSection(heading: string, section: DiffSection) {
        const content = sectionTemplate.content.cloneNode(
            true,
        ) as DocumentFragment;
        content.querySelector("[data-js-diff-viewer-heading]")!.textContent =
            heading;
        const lines = content.querySelector("[data-js-diff-viewer-lines]")!;
        for (const block of section.blocks) {
            const template = blockTemplates.get(block.kind)!;
            const element = template.content.firstElementChild!.cloneNode(true);
            element.textContent = block.text;
            lines.append(element);
        }
        return content;
    }

    // The server already rendered the first file.
    let active: Selection | undefined = files.length
        ? { path: files[0]!.path, start: 0, count: 1, directory: false }
        : undefined;

    return {
        show(selection?: Selection) {
            if (
                !selection ||
                (active?.start === selection.start &&
                    active.path === selection.path &&
                    active.directory === selection.directory)
            )
                return;
            active = selection;
            path.textContent = selection.path;
            path.scrollTop = 0;
            const content = document.createDocumentFragment();
            for (const file of files.slice(
                selection.start,
                selection.start + selection.count,
            )) {
                for (const section of file.sections) {
                    const heading = selection.directory
                        ? file.path + " · " + section.label
                        : section.label;
                    content.append(createSection(heading, section));
                }
            }
            patch.replaceChildren(content);
            patch.scrollTo(0, 0);
        },
        setWrap(enabled: boolean) {
            patch.dataset.wrap = String(enabled);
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
