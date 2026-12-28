export const logger = {
    log(message: string, ...args: unknown[]) {
        console.log("level=INFO", message, ...args);
    },

    warn(message: string, ...args: unknown[]) {
        console.warn("level=WARN", message, ...args);
    },

    error(message: string, ...args: unknown[]) {
        // Bun starts an Error's source excerpt on the same line as the message.
        const label = args[0] instanceof Error ? message + "\n" : message;
        console.error("level=ERROR", label, ...args);
    },
};
