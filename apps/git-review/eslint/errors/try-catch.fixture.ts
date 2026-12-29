// Give the typed rules the adapter's public contract at its real module path.
export const tryCatchFixture = {
    "src/lib/try-catch/index.ts": `
        export type Success<T> = { data: T; error: null };
        export type Failure<E> = { data: null; error: E };
        export type Result<T, E = Error> = Success<T> | Failure<E>;
        export declare function tryCatchAsync<T>(fn: () => Promise<T>): Promise<Result<T>>;
        export declare function tryCatchSync<T>(fn: () => T): Result<T>;
    `,
};
