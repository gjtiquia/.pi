# Dependency direction

Trace one request at runtime, then trace the imports. The direction of a call and the direction of an import can differ.

A reminder decides when a message is due. A mail provider knows how to send it.
If the provider imports reminder scheduling rules, changing the schedule also affects password resets.
Pass the prepared message to the provider instead.

If the reminder also has to understand several providers' response codes, define the outcome the reminder needs.
Have each provider translate its response at the boundary. Select the provider at startup.
A function parameter may be enough. Keep original failures available for diagnosis.

Direct use of a chosen database library is fine when the query expresses the operation clearly.
Wrapping every query behind an interface doesn't by itself separate policy from infrastructure.

Try changing a scheduling rule and replacing a provider independently.
The first should leave mail transport alone. The second should leave scheduling alone.
Wiring changes at startup are expected.

See [the dependency rule](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html).
