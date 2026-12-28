export const asyncNaming = {
    selector:
        "FunctionDeclaration[async=true][id.name=/^[a-z]/]:not([id.name=/Async$/])",
    message: "End async helper names in Async so callers know to await them.",
};
