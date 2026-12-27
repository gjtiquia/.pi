# TypeScript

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

- Value defaults
  - Use `??` for defaults such as `options.timeout ?? 5000`.
  - Prefer `if` when the right-hand side performs another workflow step, such as checking access or calling `next()`.
