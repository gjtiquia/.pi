// Even void can hide an unhandled rejection. Check Promise-like values too.
export const floatingPromises = {
    checkThenables: true,
    ignoreVoid: false,
};
