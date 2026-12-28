import { expect, test } from "bun:test";
import { lintSourceAsync } from "../lint-source";

test("keep internal errors out of HTTP bodies, not out of server logs", async () => {
    const messages = await lintSourceAsync(
        "src/routes/fragments/history/index.ts",
        `
        function POST(failure: Error, cause: Readonly<Error>, input: { message: string }) {
            status(500, failure.message);
            new Response(cause.stack, { status: 500 });
            Response.json({ error: failure }, { status: 500 });
            status(500, { detail: failure["message"] });
            console.error(failure);
            logger.error("History failed", failure);
            status(422, input.message);
            if (input.message) return { detail: cause.message };
            return "Could not load history.";
        }
        function diagnostic(error: Error) { return error.message; }
    `,
    );

    expect(messages.map(({ line }) => line)).toEqual([3, 4, 5, 6, 10]);
    for (const message of messages)
        expect(message.ruleId).toBe("git-review/no-error-response");
});

test("check thrown failure details returned from the router hook", async () => {
    const messages = await lintSourceAsync(
        "src/index.ts",
        `
        app.onError(({ error }: { error: TypeError }) => {
            if (error.stack) return error.message;
            return status(500, \`Failure: \${error.message}\`);
        });
        app.onError(({ error }: { error: TypeError }) => error.message);
    `,
    );
    expect(messages).toMatchObject([
        { line: 3, ruleId: "git-review/no-error-response" },
        { line: 4, ruleId: "git-review/no-error-response" },
        { line: 6, ruleId: "git-review/no-error-response" },
    ]);
});

test("don't render exception details in retry forms or JSON", async () => {
    const messages = await lintSourceAsync(
        "src/features/files/components/FileContent.tsx",
        `
        function POST(error?: Error) {
            if (retry && error) return <Retry error={error.message} />;
            if (invalid) return <Retry error="Choose a file." />;
            return Response.json({ message: error?.message });
        }
    `,
    );
    expect(messages.map(({ line }) => line)).toEqual([3, 5]);
});
