export type ReviewScope =
    | { kind: "changes" }
    | { kind: "files" }
    | { kind: "commit"; target: string; base?: string };

export function snapshotUrl(scope: ReviewScope, ignoreWhitespace: boolean) {
    if (scope.kind === "files") return "/fragments/files";
    const params = new URLSearchParams();
    let path = "/fragments/changes/snapshot";
    if (scope.kind === "commit") {
        path = "/fragments/history/diff";
        params.set("target", scope.target);
        if (scope.base) params.set("base", scope.base);
    }
    if (ignoreWhitespace) params.set("ignore", "1");
    return params.size ? path + "?" + params : path;
}
