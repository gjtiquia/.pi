import { expect, test } from "bun:test";
import { updateVisibility } from "./collapsible-tree";

test("reopening one folder after collapse all keeps deeper levels closed", () => {
    const src = { dataset: {}, ariaExpanded: "false", hidden: false };
    const main = {
        dataset: { parent: "0" },
        ariaExpanded: "false",
        hidden: false,
    };
    const file = {
        dataset: { parent: "1" },
        ariaExpanded: null,
        hidden: false,
    };
    const rows = [src, main, file];

    expect(updateVisibility(rows)).toEqual([src]);
    src.ariaExpanded = "true";
    expect(updateVisibility(rows)).toEqual([src, main]);
    main.ariaExpanded = "true";
    expect(updateVisibility(rows)).toEqual(rows);
    src.ariaExpanded = "false";
    expect(updateVisibility(rows)).toEqual([src]);
    src.ariaExpanded = "true";
    expect(updateVisibility(rows)).toEqual(rows);
});
