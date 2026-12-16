import { initReviewRefresh } from "../../features/worktree-review/scripts/review-refresh";

for (const root of document.querySelectorAll<HTMLElement>(
    "[data-js-review-refresh]",
)) {
    initReviewRefresh(root);
}
