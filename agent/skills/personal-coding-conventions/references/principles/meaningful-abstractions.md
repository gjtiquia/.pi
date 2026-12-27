# Meaningful abstractions

Compare what a caller must know before and after the proposed change.
Name a responsibility the caller can hand over, or a mistake the interface prevents.

- A transaction that reserves stock and records the reservation can be worth naming even with one caller.
  A second write failure should leave stock unchanged. Test that through the operation.
- A repository with one method per database call still makes callers assemble the transaction.
  If removing it just reveals the same queries with better types, use the queries directly.

Read the call site and follow one failure. Does the name explain the outcome?
Can the caller still choose how to recover? If you must open each forwarding method to answer,
try removing the layer before adding another.

Keep an existing boundary when it carries a real contract, such as compatibility for external clients.
A low reference count alone says nothing about that obligation.

See [the cost of carrying speculative code](https://martinfowler.com/bliki/Yagni.html).
