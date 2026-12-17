# Owning software I didn't type

I want to delegate implementation and still feel like the software is mine.

When I write code by hand, I keep running into my own decisions. I see the awkward name every time I call the function.
I notice the extra tap because I have to try the feature again. I know where to start tomorrow.
Giving an agent the implementation also gives away those small opportunities to notice things, unless I make room for them.

## What I've noticed in my projects

- On one project, I put serious thought into the business rules, tests and reviews.
  I could leave a feature running unattended and come back to a passing suite.
  I also tried the product less and felt less able to shape the next change.
  One module already had several unrelated responsibilities in its first diff. Waiting for it to grow was already too late.

- On another project, I worked with agents on a rewrite. I was there for most of it, often just glancing at diffs.
  The back and forth mattered more than who typed each line.
  I remember working through why an unrelated article edit shouldn't break a test.
  A test of the exact words needs its own article. A test of navigation needs to prove the reader got to the right place.

- Some of my favorite changes were gardening.
  I kept a piece of logic inside one feature until a second feature needed it too.
  Moving the tests with that behavior made it possible to understand what I was sharing.

- When I review a change on my phone, I start with paths and statuses.
  I can fold a directory when I've finished with it. That small convenience depends on the code having meaningful neighborhoods.
  A better diff viewer can only do so much for a change scattered across unrelated places.

## Make gardening enjoyable

I want to spend five spare minutes improving something, not spend them reconstructing where it lives.
A good directory listing tells me what I can ignore. A good test name tells me which promise I might break.
A working local app lets me try an idea before I've built a whole plan around it.

When reviewing, I like to ask: if I wanted to change just this detail myself, would I know where to go?
If the answer is no, it's worth pausing while the cost of changing direction is still small.
Sometimes renaming a file is enough. Sometimes the interesting discovery is that I don't want the feature at all.

[How I decide what to automate](earning-trust.md)
