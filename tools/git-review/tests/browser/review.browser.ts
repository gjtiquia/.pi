import { basename } from "node:path";
import { expect, test } from "./review.fixture";

const changesSnapshot = "**/fragments/changes/snapshot";
const patchHook = "[data-js-diff-viewer-patch]";
const diffPathHook = "[data-js-diff-viewer-path]";

test("refresh keeps the selected change, sibling fold, layout and reading position", async ({
    page,
    repository,
    isMobile,
}) => {
    await page.goto("/");
    const tree = page.getByRole("navigation", { name: "File tree" });
    const name = basename(repository.root);
    await expect(page).toHaveTitle(name + " · Git review");
    const label = page
        .getByRole("navigation", { name: "Review modes" })
        .getByText(name, { exact: true });
    await expect(label).toBeInViewport();
    const archive = tree.locator('button[value="archive/"]');
    const closedFile = tree.locator('button[value="archive/closed.txt"]');
    const guide = tree.locator('button[value="docs/guide.txt"]');
    const patch = page.locator(patchHook);
    const viewerOnly = page.getByRole("button", { name: "Diff only" });

    await archive.click();
    await expect(closedFile).toBeHidden();
    await guide.click();
    await viewerOnly.click();
    await expect(tree).toBeHidden();
    await expect(patch).toContainText("working copy line 180");
    const readingTop = await patch.evaluate((element) => {
        element.scrollTop = element.scrollHeight / 2;
        return element.scrollTop;
    });
    expect(readingTop).toBeGreaterThan(0);

    // A new path proves a real snapshot replaced the old one without changing the guide.
    await repository.write("new-after-refresh.txt", "new on disk");
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    if (isMobile) await refresh.tap();
    else await refresh.click();
    await expect(page.getByText("4 files", { exact: true })).toBeVisible();
    await expect(label).toBeInViewport();
    await expect(viewerOnly).toHaveAttribute("aria-pressed", "true");
    await expect(tree).toBeHidden();
    await expect(page.locator(diffPathHook)).toHaveText("docs/guide.txt");
    await expect
        .poll(() => patch.evaluate((element) => element.scrollTop))
        .toBe(readingTop);

    await page.getByRole("button", { name: "Split view" }).click();
    await expect(guide).toHaveAttribute("aria-current", "true");
    await expect(archive).toHaveAttribute("aria-expanded", "false");
    await expect(closedFile).toBeHidden();

    await page.keyboard.press("j");
    await expect(page.locator(diffPathHook)).toHaveText("docs/next.txt");
    await expect(patch).toContainText("+working copy of next file");
    await page.keyboard.press("k");
    await expect(guide).toHaveAttribute("aria-current", "true");
});

test("tabs keep their own selection and route navigation to the visible panel", async ({
    page,
}) => {
    await page.goto("/");
    const tabs = page.getByRole("navigation", { name: "Review modes" });
    const changes = tabs.getByRole("button", { name: "Changes" });
    const history = tabs.getByRole("button", { name: "History" });
    const files = tabs.getByRole("button", { name: "Files" });
    const tree = page.getByRole("navigation", { name: "File tree" });
    const content = page.locator("#file-content");

    await tree.locator('button[value="archive/closed.txt"]').click();
    await files.click();
    await expect(files).toHaveAttribute("aria-pressed", "true");
    await expect(content).toHaveText("archived working copy");
    await tree.locator('button[value="docs/guide.txt"]').click();
    await expect(content).toContainText("working copy line 180");

    await page.keyboard.press("2");
    await expect(history).toHaveAttribute("aria-pressed", "true");
    await expect(
        page.getByRole("button", { name: /Target revision/ }),
    ).toBeVisible();
    await expect(tree).toHaveCount(0);

    await changes.click();
    await expect(changes).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(diffPathHook)).toHaveText("archive/closed.txt");
    await page.keyboard.press("3");
    await expect(files).toHaveAttribute("aria-pressed", "true");
    await expect(content).toContainText("working copy line 180");

    await page.keyboard.press("j");
    await expect(content).toHaveText("working copy of next file");
    await changes.click();
    await expect(page.locator(diffPathHook)).toHaveText("archive/closed.txt");
});

test("a delayed file response cannot replace the selected folder's summary", async ({
    page,
}) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const content = page.locator("#file-content");
    const tree = page.getByRole("navigation", { name: "File tree" });
    const guide = tree.locator('button[value="docs/guide.txt"]');
    const folder = tree.locator('button[value="docs/"]');
    await expect(content).toHaveText("archived working copy");

    const delayedGuide = (url: URL) =>
        url.pathname === "/fragments/files/content" &&
        url.searchParams.get("path") === "docs/guide.txt";
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route(
        delayedGuide,
        async (route) => {
            await held;
            await route.continue();
        },
        { times: 1 },
    );

    // Wait until HTMX processes the released response, not just until it reaches the browser.
    await guide.evaluate((row) => {
        row.addEventListener(
            "htmx:finally:request",
            () => row.setAttribute("data-preview-finished", ""),
            { once: true },
        );
    });
    try {
        const requested = page.waitForRequest((request) =>
            delayedGuide(new URL(request.url())),
        );
        await guide.click();
        await requested;
        await expect(content).toHaveText("Loading…");
        await folder.click();
        await expect(folder).toHaveAttribute("aria-current", "true");
        await expect(content).toHaveText("2 files · select a file to read");
    } finally {
        release();
    }
    await expect(guide).toHaveAttribute("data-preview-finished", "");
    await expect(content).toHaveText("2 files · select a file to read");
    await expect(page.locator("[data-js-file-preview-path]")).toHaveText(
        "docs/",
    );

    await folder.click();
    await guide.click();
    await expect(content).toContainText("working copy line 180");
});

test("reversing an explicit commit comparison reverses the patch and keeps keyboard navigation", async ({
    page,
    repository,
    isMobile,
}) => {
    await page.goto("/");
    await page.getByRole("button", { name: "History", exact: true }).click();
    const base = page.getByRole("button", { name: /Base revision/ });
    const target = page.getByRole("button", { name: /Target revision/ });
    if (isMobile) {
        await page.getByRole("button", { name: "Compare", exact: true }).tap();
        await base.tap();
    } else {
        await base.click({ modifiers: ["ControlOrMeta"] });
    }
    await expect(page.getByRole("status")).toContainText("pick target");
    await target.click();

    const comparison = page.locator("#commit-review");
    const patch = comparison.locator(patchHook);
    const baseLabel = comparison.getByTitle(repository.base);
    const targetLabel = comparison.getByTitle(repository.target);
    await expect(baseLabel).toHaveText(repository.base.slice(0, 8) + " →");
    await expect(targetLabel).toHaveText(repository.target.slice(0, 8));
    await expect(patch).toContainText("-base guide");
    await expect(patch).toContainText("+target guide");
    await expect(patch).not.toContainText("intermediate guide");

    await page.getByRole("button", { name: "Swap base and target" }).click();
    await expect(targetLabel).toHaveText(repository.target.slice(0, 8) + " →");
    await expect(baseLabel).toHaveText(repository.base.slice(0, 8));
    await expect(patch).toContainText("-target guide");
    await expect(patch).toContainText("+base guide");

    await page.keyboard.press("j");
    await expect(comparison.locator(diffPathHook)).toHaveText("docs/next.txt");
    await expect(patch).toContainText("-target next file");
});

test("an unavailable comparison leaves the log open for retry", async ({
    page,
}) => {
    await page.goto("/");
    await page.getByRole("button", { name: "History", exact: true }).click();
    const target = page.getByRole("button", { name: /Target revision/ });
    await page.route(
        "**/fragments/history/diff?*",
        (route) => route.fulfill({ status: 404, body: "Unavailable" }),
        { times: 1 },
    );
    await target.click();
    await expect(page.getByRole("alert")).toContainText(
        "Couldn't load history",
    );
    await expect(target).toBeVisible();
    await target.click();
    await expect(page.locator("#commit-review")).toContainText("+target guide");
});

test("a failed preview keeps the retry message and tree usable", async ({
    page,
}) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const content = page.locator("#file-content");
    await expect(content).toHaveText("archived working copy");
    await page.route(
        "**/fragments/files/content?*",
        (route) =>
            route.fulfill({ status: 500, body: "Cannot load Git review." }),
        { times: 1 },
    );
    await page
        .getByRole("navigation", { name: "File tree" })
        .locator('button[value="docs/guide.txt"]')
        .click();
    await expect(content).toHaveText("Preview failed. Refresh to retry.");
    await page.keyboard.press("r");
    await expect(content).toContainText("working copy line 180");
});

test("a 500 during refresh keeps the old snapshot and a retry loads the new one", async ({
    page,
    repository,
}) => {
    await page.goto("/");
    await page
        .getByRole("navigation", { name: "File tree" })
        .locator('button[value="docs/next.txt"]')
        .click();
    const patch = page.locator(patchHook);
    const refresh = page.getByRole("button", { name: "Refresh", exact: true });
    const failure = page.getByRole("alert");
    await expect(patch).toContainText("+working copy of next file");

    await repository.write("docs/next.txt", "updated next file");
    await page.route(
        changesSnapshot,
        (route) =>
            route.fulfill({
                status: 500,
                contentType: "text/plain",
                body: "Cannot load Git review.",
            }),
        { times: 1 },
    );
    const failedResponse = page.waitForResponse(changesSnapshot);
    await refresh.click();
    expect((await failedResponse).status()).toBe(500);
    await expect(failure).toHaveText(
        "Refresh failed. Showing the previous snapshot.",
    );
    await expect(page.locator(diffPathHook)).toHaveText("docs/next.txt");
    await expect(patch).toContainText("+working copy of next file");
    await expect(patch).not.toContainText("+updated next file");
    await expect(refresh).toBeEnabled();

    await refresh.click();
    await expect(patch).toContainText("+updated next file");
    await expect(page.locator(diffPathHook)).toHaveText("docs/next.txt");
    await expect(failure).toBeEmpty();
});
