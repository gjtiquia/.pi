# TypeScript

- Project tooling
  - In TypeScript projects, use TypeScript for project-authored scripts, tooling and configuration wherever supported.
  - Include them in the project’s typechecking and relevant lint rules.
    Leave generated assets, vendored code and files that require another language in their native formats.

- Feature layout
  - For an app with several distinct features, start with `src/features/<feature>/`.
  - A search route can stay in the framework's routes directory while ranking logic lives in `src/features/search/`.
  - Prefer the existing layout if it already makes feature ownership clear.

- Entry points
  - When a directory owns a multi-step operation, expose the operation from `index.ts`.
  - Show the order of steps there so callers need not import helpers and reconstruct the sequence.
  - A single-purpose file does not need a directory or a barrel of re-exports.

- Constructors and configuration
  - Use `create` for a function that returns a new instance. Use `initialize` to prepare existing state.
  - Read required settings with a shared helper such as `requiredEnv("API_KEY")` when configuring the dependency.
    Reject missing or blank values and name the setting in the error, not its value.
  - Keep optional defaults visible at the call site, e.g. `process.env.PORT ?? "3000"`.

- Async work and failures
  - In a new project, prefer an `Async` suffix for promise-returning helpers. Follow existing naming and framework contracts.
  - Make expected failures explicit at the call site. Catch exceptions where you can recover, translate them or clean up.
    Don't wrap every call just to avoid throwing.
  - When the caller needs to act, prefer returning a failure value from code we own.
    Use `Result<T>` for data or an error, or `Error | null` for an operation without a payload.
    Ordinary lookup absence can stay `undefined` or `null`. Distinguish failures only when the caller responds differently.
  - Use `tryCatchAsync(() => ...)` or `tryCatchSync(() => ...)` to adapt throwing platform or library APIs.
    Start the operation inside the callback. Call a function that already returns a failure value directly.
  - Group operations with the same recovery. Split where the next action changes.
    Name the result, handle errors early and leave success last instead of `return tryCatchAsync(...)`.
  - Keep throws for failed prerequisites, broken invariants or a library contract that requires one.
    If a transaction commits on return, throw inside it to roll back and handle the rejection outside.

- Value defaults
  - Use `??` for defaults such as `options.timeout ?? 5000`.
  - Prefer `if` when the right-hand side performs another workflow step, such as checking access or calling `next()`.
