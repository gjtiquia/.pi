import { onTestFinished } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function createTestDirectory() {
    const path = mkdtempSync(join(tmpdir(), "git-review-tools-"));
    onTestFinished(() => rmSync(path, { recursive: true, force: true }));
    return path;
}
