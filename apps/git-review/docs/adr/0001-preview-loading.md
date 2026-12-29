# Load patches together and file contents on demand

Reviewers step through many changes and can select an entire directory.
We accept a larger initial response for bounded patch previews so moving through a diff needs no network round trip.
Files can cover the entire repository, so we fetch individual previews on demand rather than sending all file contents.
