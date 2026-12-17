# Earning trust in automation

I trust an agent with a task when I know what evidence I'd expect back and what I'll still need to judge myself.
That line moves with experience.

## Turn a repeated correction into a better default

If I keep asking where a route goes, I'd rather have an obvious neighbor to copy than a longer checklist.
If I keep catching a missing permission check, a well-named example isn't enough.
I'd look for one place to apply the policy and a test showing both who gets through and who doesn't.

The distinction matters. A project can have excellent instructions and still make the wrong thing easier to do.
Before writing another rule, I try to name the decision I had to make twice.
Can a name, a default, a module boundary or an automated check make it once?
Sometimes the answer is no. Whether the product feels good in my hand is still my job.

## Buy confidence where the failure is visible

I like a pyramid of tests because I want to run the common ones constantly.
An expensive default suite once exhausted the memory on my development VPS.
The cost wasn't just the crash. It made checking my work something to postpone.

For a rounding bug, a few amounts and expected results tell the story.
For a failed database write, I want to see what actually persisted.
For a focus bug after an HTML swap, I need a browser.
A second test at another layer earns its place when it catches a different mistake.

When I'm unsure about a test, I like to break the behavior on purpose in a disposable copy.
Does the right test fail for the reason I expected? Can I change unrelated content and keep it green?
A passing suite is much more useful when I have some idea what it would catch.

## Test the starting point too

Give a fresh contributor a real task without describing the intended architecture.
Then give someone else the result to extend. Ask a third person to explain how it works and where it could fail.
I learn more from watching where they hesitate than from asking whether the docs look good.

A different, equally clear solution isn't a failure.
If people repeatedly struggle at the same spot, make the smallest change that might help and try again.
I want to keep the feedback loop even as I automate more of the work.
