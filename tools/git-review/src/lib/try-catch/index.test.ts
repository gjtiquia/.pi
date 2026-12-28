import { expect, test } from "bun:test";
import { tryCatchAsync, tryCatchSync, type Result } from "./index";

test("pass a callback to tryCatchAsync and check the error before using the value", async () => {
    const { data, error } = await tryCatchAsync(() => Promise.resolve("hello"));
    const message = error ? "Unavailable" : data.toUpperCase();
    expect(message).toBe("HELLO");
});

test("handle reading and parsing together when both failures have the same outcome", async () => {
    async function readUrlAsync(response: Response): Promise<Result<URL>> {
        const { data, error } = await tryCatchAsync(async () => {
            const text = await response.text();
            return new URL(text);
        });
        if (error) return { data: null, error };

        return { data, error: null };
    }

    // Our function already returns a Result. Call it directly.
    const response = new Response("https://example.com/");
    const { data, error } = await readUrlAsync(response);
    expect(error).toBeNull();
    expect(data?.hostname).toBe("example.com");

    const alreadyRead = await readUrlAsync(response);
    expect(alreadyRead.error).toBeInstanceOf(Error);

    const malformed = await readUrlAsync(new Response("not a URL"));
    expect(malformed.error).toBeInstanceOf(TypeError);
});

test("a rejection preserves the original error and its cause", async () => {
    const cause = new Error("disk full");
    const failure = new Error("write failed", { cause });
    const { data, error } = await tryCatchAsync(() => Promise.reject(failure));

    expect(data).toBeNull();
    expect(error).toBe(failure);
    expect(error?.cause).toBe(cause);
});

test("pass a callback to tryCatchSync for operations that can throw immediately", () => {
    const parsed = tryCatchSync(() => JSON.parse('{"count": 3}'));
    expect(parsed).toEqual({ data: { count: 3 }, error: null });

    const invalid = tryCatchSync(() => JSON.parse("{"));
    expect(invalid.data).toBeNull();
    expect(invalid.error).toBeInstanceOf(SyntaxError);
});

test("non-Error failures become Errors with a readable message", async () => {
    const rejected = await tryCatchAsync(() => Promise.reject("offline"));
    const thrown = tryCatchSync(() => {
        throw 42;
    });

    expect(rejected.error).toBeInstanceOf(Error);
    expect(rejected.error?.message).toBe("offline");
    expect(thrown.error).toBeInstanceOf(Error);
    expect(thrown.error?.message).toBe("42");
});

test("tryCatchAsync also catches a throw before the callback returns a promise", async () => {
    const { data, error } = await tryCatchAsync(() =>
        new Request("not a URL").text(),
    );
    expect(data).toBeNull();
    expect(error).toBeInstanceOf(TypeError);
});

test("return a typed failure directly for an expected business rule", () => {
    function withdraw(
        balance: number,
        amount: number,
    ): Result<number, { type: "insufficient-funds" }> {
        if (amount > balance) {
            return { data: null, error: { type: "insufficient-funds" } };
        }
        return { data: balance - amount, error: null };
    }

    const rejected = withdraw(5, 6);
    expect(rejected.error?.type).toBe("insufficient-funds");
    expect(rejected.data).toBeNull();

    // Zero is valid data. Check error, not the truthiness of data.
    const { data, error } = withdraw(5, 5);
    const message = error ? "Insufficient funds" : `Balance: ${data}`;
    expect(message).toBe("Balance: 0");
});
