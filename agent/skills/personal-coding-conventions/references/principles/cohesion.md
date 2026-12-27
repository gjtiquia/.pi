# Cohesion

A change is easy to miss when several files independently encode the same decision.
The opposite problem is a shared function full of switches for callers that want different things.

Ask who would request each change and whether changing only one side would be a bug.

- An invoice preview and the final invoice must agree on rounding. Give both the same calculation.
  A test using a price exactly on a rounding boundary should agree with an independently worked example.
- A dashboard estimate happens to use the same calculation today. If the estimate may round differently,
  keep that choice with the dashboard. Don't add a dashboard mode to the invoice calculation.

Try one requirement that affects both callers and another that affects only one.
Look for a missed edit in the first case and unintended behavior in the second.
The right split may be two explicit decisions using the same lower-level operation.

See [single responsibility](https://blog.cleancoder.com/uncle-bob/2014/05/08/SingleReponsibilityPrinciple.html).
