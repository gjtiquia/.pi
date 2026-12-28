import { test as base } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
    reviewRepositoryEnv,
    seedReviewRepository,
} from "../support/review-repository";

type Repository = Awaited<ReturnType<typeof seedReviewRepository>>;

export const test = base.extend<{ repository: Repository }>({
    repository: async ({}, use) => {
        const root = await mkdtemp(join(tmpdir(), "git-review-browser-"));
        try {
            await use(await seedReviewRepository(root));
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    },
    baseURL: async ({ repository }, use) => {
        const script = fileURLToPath(new URL("./server.ts", import.meta.url));
        const server = spawn(
            "bun",
            ["--no-env-file", script, repository.root],
            {
                env: reviewRepositoryEnv,
                stdio: ["ignore", "pipe", "inherit"],
            },
        );
        const closed = once(server, "close");
        const stdout = createInterface({ input: server.stdout });
        try {
            const [url] = await Promise.race([
                once(stdout, "line"),
                closed.then(([code, signal]) => {
                    throw new Error(
                        `Git Review server exited before startup: ${signal ?? code}`,
                    );
                }),
            ]);
            await use(url);
        } finally {
            stdout.close();
            server.kill();
            await closed.catch(() => {}); // Startup already reports spawn errors.
        }
    },
});

export { expect } from "@playwright/test";
