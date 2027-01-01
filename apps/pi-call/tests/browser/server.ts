import { createInterface } from "node:readline";
import type { PiRequest, SessionEvent, SessionState } from "../../src/protocol";
import { createCallServer } from "../../src/server/call-server";
import { parseSettings } from "../../src/server/settings";

// Run the built app and its real Pi socket, but replace both ends of the bridge.
// Never start Tailscale, read .env, contact an API or send work to the user's Pi.
export type Offer = { type: "offer"; provider: "openai-realtime" | "openai-live"; sdp: string };
export type Output = { type: "ready"; origin: string } | Offer | Extract<PiRequest, { type: "prompt" }>;
export type Input = SessionEvent | { type: "answer"; sdp: string };

function send(event: Output) {
	process.stdout.write(`${JSON.stringify(event)}\n`);
}

const state: SessionState = { project: "demo", title: "Browser session", busy: false, activity: "Idle", discuss: true };
const answer = Promise.withResolvers<string>();

async function exchangeAsync(provider: Offer["provider"], sdp: string) {
	send({ type: "offer", provider, sdp });
	return { sdp: await answer.promise, hangUpAsync: async () => {} };
}

const server = createCallServer({
	settingsAsync: async () => parseSettings({
		PI_CALL_PROVIDER: "gemini", GEMINI_API_KEY: "test-google", XAI_API_KEY: "test-xai", OPENAI_API_KEY: "test-openai",
	}),
	credentialAsync: async ({ provider }) => ({ secret: provider === "gemini-live" ? "auth_tokens/browser-test" : "browser-test" }),
	answerAsync: (_, sdp) => exchangeAsync("openai-realtime", sdp),
	liveAnswerAsync: (_, sdp) => exchangeAsync("openai-live", sdp),
	sendPi(request) {
		if (request.type === "subscribe") {
			server.publish({ type: "state", state });
			server.publish({ type: "context", messages: [{ role: "user", text: "We're testing the cart." }] });
		} else {
			send(request);
		}
	},
});

const input = createInterface({ input: process.stdin });
input.on("line", line => {
	const event: Input = JSON.parse(line);
	if (event.type === "answer") answer.resolve(event.sdp);
	else server.publish(event);
});
input.on("close", () => void server.stopAsync());
server.setOrigin("https://phone.invalid:8443");
send({ type: "ready", origin: `http://127.0.0.1:${server.port}` });
