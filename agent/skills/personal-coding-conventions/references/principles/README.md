# Design principles

Start with a concrete change that was hard to make, easy to get wrong or likely to recur.
Pick the question that explains the friction. These are alternatives to consider, not steps to complete.

- [Cohesion](cohesion.md): should similar code live together or change independently?
- [Information hiding](information-hiding.md): which decision should callers be able to forget?
- [Dependency direction](dependency-direction.md): which side owns the policy, and who should know about whom?
- [Meaningful abstractions](meaningful-abstractions.md): what does the extra layer buy its callers?
- [Change locality](change-locality.md): how can I tell whether a change stayed with its owner?

Prefer a working example over a new rule. When two principles disagree, try the smallest change that distinguishes them.
If both designs make that change equally clear and safe, keep the familiar one.
For the longer-term goal, see [ownership and gardening](../../philosophy/README.md).
