export const environmentDump = {
    selector:
        'CallExpression[callee.object.name=/^(console|logger)$/] > MemberExpression[object.name=/^(process|Bun)$/][property.name="env"]',
    message:
        "Don't log the whole environment. Select a non-sensitive value such as VERSION.",
};
