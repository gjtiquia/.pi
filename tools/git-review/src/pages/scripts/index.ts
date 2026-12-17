import { initKeyboard } from "../../features/review-workspace/scripts/keyboard";
import { initReviewTabs } from "../../features/review-workspace/scripts/review-tabs";
import { initCommitHistory } from "../../features/history/scripts/commit-history";
import { initReviewRefresh } from "../../features/worktree-review/scripts/review-refresh";

const workspace = document.querySelector<HTMLElement>("[data-js-review-tabs]")!;
const tabs = initReviewTabs(workspace, {
    Changes: initReviewRefresh(
        workspace.querySelector(
            '[data-js-review-tabs-panel="Changes"] [data-js-review-refresh]',
        )!,
    ),
    History: initCommitHistory(
        workspace.querySelector("[data-js-commit-history]")!,
    ),
    Files: initReviewRefresh(
        workspace.querySelector(
            '[data-js-review-tabs-panel="Files"] [data-js-review-refresh]',
        )!,
    ),
});
if (workspace.matches("[data-js-keyboard]"))
    initKeyboard(document, tabs.handleKey);
