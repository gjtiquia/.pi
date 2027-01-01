import type { CommandDefinition } from "../core/command-router.js";
import type { CallAction, CommandHost } from "../host.js";

export const callActions = {
	start: "start or reuse the browser call for this Pi session",
	status: "show the phone and local links if a call is running",
	stop: "stop the browser call and close its tailnet link",
} satisfies Record<CallAction, string>;

export function createCallCommand(host: Pick<CommandHost, "call">): CommandDefinition {
	const run = (action: CallAction) => host.call?.(action) ?? "Pi Call is unavailable in this session.";

	return {
		name: "call",
		sessionRequired: true,
		usage: ["!call / !call help — usage"],
		actions: {
			start: { args: "none", description: callActions.start, run: () => run("start") },
			status: { args: "none", description: callActions.status, run: () => run("status") },
			stop: { args: "none", description: callActions.stop, run: () => run("stop") },
		},
	};
}
