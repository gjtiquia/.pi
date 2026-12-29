// Theo's preferred way of handling try/catch in TypeScript
// https://gist.github.com/t3dotgg/a486c4ae66d32bf17c09c73609dacc5b
// YouTube: https://www.youtube.com/watch?v=Y6jT-IkV0VM&t=1799s

// Types for the result object with discriminated union
export type Success<T> = {
    data: T;
    error: null;
};

export type Failure<E> = {
    data: null;
    error: E;
};

export type Result<T, E = Error> = Success<T> | Failure<E>;

// Main wrapper function
export async function tryCatchAsync<T>(
    fn: () => Promise<T>,
): Promise<Result<T>> {
    try {
        const data = await fn();
        return { data, error: null };
    } catch (error) {
        return { data: null, error: toError(error) };
    }
}

// (GJ): Synchronous version of the wrapper function
export function tryCatchSync<T>(fn: () => T): Result<T> {
    try {
        const data = fn();
        return { data, error: null };
    } catch (error) {
        return { data: null, error: toError(error) };
    }
}

// (GJ) because sometimes ints or strings are thrown instead of Error objects, this function converts them to Error objects
export function toError(error: unknown): Error {
    if (error instanceof Error) return error;

    return new Error(String(error));
}

export function printErrors(errors: Error[]) {
    for (let i = 0; i < errors.length; i++) {
        const error = errors[i];
        if (!error) continue;

        console.error(
            `Error ${i + 1}/${errors.length}: ${error.message}`,
        );
        console.error(error);
    }
}
