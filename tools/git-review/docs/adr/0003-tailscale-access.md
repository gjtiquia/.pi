# Trust access to the Tailscale port

The intended reviewers trust everyone who can reach the host's review port over Tailscale.
We bind to the host's Tailscale IPv4 address without a separate application token so a phone can open the link directly.
The random port is not a secret: anyone with that access can read files and history.
