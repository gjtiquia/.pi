import { expect, test } from "./call.fixture";
import type { Offer } from "./server";

declare global {
	interface Window {
		remotePeer: RTCPeerConnection;
		callerPeer: RTCPeerConnection;
		micSink: HTMLAudioElement;
		events: RTCDataChannel;
		commands: unknown[];
	}
}

// The fake provider is a second *real* WebRTC peer in the same browser. Return
// the mic track as the remote speaker track; only the model's events are scripted.
async function answerAsync({ provider, sdp }: Offer) {
	const peer = new RTCPeerConnection({ iceServers: [] });
	window.remotePeer = peer;
	window.commands = [];
	peer.ondatachannel = ({ channel }) => {
		window.events = channel;
		channel.onmessage = event => {
			const command = JSON.parse(event.data);
			window.commands.push(command);
			if (provider === "openai-realtime" && command.type === "session.update") {
				channel.send(JSON.stringify({ type: "session.updated", session: command.session }));
			}
		};
		if (provider === "openai-live") {
			const start = () => channel.send(JSON.stringify({ type: "session.started" }));
			if (channel.readyState === "open") start();
			else channel.onopen = start;
		}
	};
	await peer.setRemoteDescription({ type: "offer", sdp });
	const [receiver] = peer.getReceivers();
	// Chromium advances its inbound audio decoder when a media element consumes the track.
	const received = new MediaStream([receiver.track]);
	window.micSink = new Audio();
	window.micSink.autoplay = true;
	window.micSink.srcObject = received;
	peer.addTrack(receiver.track, received);
	await peer.setLocalDescription(await peer.createAnswer());
	if (peer.iceGatheringState !== "complete") {
		await new Promise<void>(resolve => {
			peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === "complete") resolve(); };
		});
	}
	return peer.localDescription!.sdp;
}

for (const provider of ["openai-realtime", "openai-live"] as const) {
	test(`${provider} connects real audio tracks and a data channel over loopback`, async ({ page, call }) => {
		await page.evaluate(() => {
			RTCPeerConnection.prototype.createOffer = new Proxy(RTCPeerConnection.prototype.createOffer, {
				apply(target, peer, args) { window.callerPeer = peer; return Reflect.apply(target, peer, args); },
			});
		});
		await page.getByRole("combobox").selectOption(provider);
		await page.getByRole("button", { name: "Join call" }).click();
		await expect.poll(() => call.offers).toHaveLength(1);
		const [offer] = call.offers;
		expect(offer.provider).toBe(provider);
		const sdp = await page.evaluate(answerAsync, offer);
		call.publish({ type: "answer", sdp });
		await expect(page.getByRole("heading", { name: "On the call" })).toBeVisible();
		expect(await page.evaluate(() => window.events.label)).toBe("oai-events");
		expect(await page.evaluate(() => window.micTracks[0].enabled)).toBe(true);
		await expect.poll(() => page.evaluate(() => window.speaker?.currentTime)).toBeGreaterThan(0);
		// Packets and media time alone also advance for a stream of silence.
		await expect.poll(() => page.evaluate(async () => {
			const energy = async (peer: RTCPeerConnection) => {
				let total = 0;
				const stats = await peer.getStats();
				stats.forEach(report => {
					if (report.type === "inbound-rtp") total += report.totalAudioEnergy;
				});
				return total;
			};
			return Math.min(await energy(window.remotePeer), await energy(window.callerPeer));
		})).toBeGreaterThan(0);

		const text = "I can hear you.";
		const caption = provider === "openai-live"
			? { type: "session.output_transcript.delta", delta: text, start_ms: 0, end_ms: 500 }
			: { type: "response.output_audio_transcript.done", item_id: "reply", transcript: text };
		await page.evaluate(event => window.events.send(JSON.stringify(event)), caption);
		await expect(page.getByRole("region", { name: "Live captions" })).toContainText(text);
		await expect.poll(() => page.evaluate(() => JSON.stringify(window.commands))).toContain("We're testing the cart.");
		await page.getByRole("button", { name: "Hang up" }).click();
		await expect.poll(() => page.evaluate(() => window.events.readyState)).toBe("closed");
		expect(await page.evaluate(() => window.micTracks[0].readyState)).toBe("ended");
		expect(await page.evaluate(() => window.speaker?.srcObject)).toBeNull();
		await page.evaluate(() => {
			window.remotePeer.close();
			window.micSink.srcObject = null;
		});
	});
}
