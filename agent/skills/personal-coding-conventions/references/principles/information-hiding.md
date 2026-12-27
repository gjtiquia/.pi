# Information hiding

Look for callers that must know the same encoding, ordering constraint or cleanup sequence to use a capability correctly.
Put the decision where the code can enforce it.

For example, a writer generates attachment keys and a reader recognizes them.
If the reader reconstructs the naming convention from scratch, a successful write can produce an unreadable attachment.
Keep generation and recognition together. Callers still decide who can access the attachment.

Test both directions of change:

- Generate a new key, check its intended format, then read through the normal entry point.
- Read a fixed key from an earlier release. A test using only today's generator can pass when both sides break old data.
  Whether old keys should remain usable is a product decision. Check it before changing stored formats.

Keep decisions visible when the caller must choose. A helper that silently retries a charge hides a business risk,
not just a transport detail.

See [Parnas on module boundaries](https://doi.org/10.1145/361598.361623).
