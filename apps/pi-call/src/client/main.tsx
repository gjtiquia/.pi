import {
	AudioLines, Captions, CircleAlert, GitBranch, LoaderCircle, Mic, MicOff, Phone, PhoneOff, ShieldCheck,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { providers, type VoiceCatalog, type VoiceChoice } from "../providers";
import { createCallController } from "./controller";
import type { CallController, CallView } from "./view";
import "./style.css";

const controller = createCallController();
createRoot(document.getElementById("root")!).render(<CallScreen controller={controller} />);

function CallScreen({ controller }: { controller: CallController }) {
	const [catalog, setCatalog] = useState<VoiceCatalog>();
	const [configError, setConfigError] = useState<string>();
	const [choice, setChoice] = useState<VoiceChoice>();
	useEffect(() => {
		void loadCatalogAsync().then(result => {
			if ("error" in result) return setConfigError(result.error);
			setCatalog(result);
			setChoice(result.choices.find(c => c.provider === result.preferred));
		});
	}, []);
	const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
	const isLive = view.phase === "live";
	const isConnecting = view.phase === "connecting";
	const finished = view.phase === "ended" || view.phase === "error";
	const { title, detail, status } = describeCall(view);
	const error = configError ?? view.error;

	return (
		<main className="screen mx-auto flex w-full max-w-[31rem] flex-col">
			<header className="flex items-center justify-between gap-4">
				<div className="flex items-center gap-2.5 text-[0.9375rem] font-semibold tracking-tight text-white">
					<span className="grid size-9 place-items-center rounded-xl border border-[#3b3055] bg-[#251d38] text-[#c2a6ff]">
						<AudioLines size={18} strokeWidth={1.9} aria-hidden="true" />
					</span>
					<div>Pi Call
						{choice && (isLive || isConnecting) && <p className="text-xs font-normal text-[#b8aec8]">{providers[choice.provider].label}</p>}
					</div>
				</div>
				<div className="status flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium" data-phase={configError ? "error" : view.phase}>
					<span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
					{configError ? "Unavailable" : status}
				</div>
			</header>

			<section className="hero flex flex-1 flex-col items-center justify-center text-center" aria-label="Call status">
				{!finished && <div className="orb" data-speaking={isLive && view.speaking ? view.speaking : undefined} aria-hidden="true">
					<div className="orb-outer" />
					<div className="orb-inner">
						{isConnecting ? <LoaderCircle className="motion-safe:animate-spin" size={34} strokeWidth={1.65} /> :
							view.muted ? <MicOff size={32} strokeWidth={1.65} /> : <AudioLines size={38} strokeWidth={1.45} />}
					</div>
				</div>}
				<div role="status">
					<h1 className="mt-3 text-[2rem] leading-tight font-semibold tracking-[-0.045em] text-[#f5f0ff] sm:text-[2.5rem]">{title}</h1>
					<p className="mx-auto mt-2 max-w-[23rem] text-sm leading-relaxed text-[#b8aec8] sm:text-[0.9375rem]">{detail}</p>
				</div>
				{isLive && <CallTimer />}
			</section>

			<div className="flex flex-col gap-3">
				{view.session && <SessionCard session={view.session} connected={isLive || isConnecting} />}
				{isLive && <CaptionPanel captions={view.captions} isLive />}
				{finished && view.captions.length > 0 && (
					<details className="text-xs text-[#c4b4e1]">
						<summary className="cursor-pointer px-2 py-1.5">Review last call’s captions</summary>
						<CaptionPanel captions={view.captions} isLive={false} />
					</details>
				)}
				{error && (
					<div className="flex gap-2.5 rounded-2xl border border-[#593443] bg-[#2c1b25] px-3.5 py-3 text-sm leading-relaxed text-[#ffc0cc]" role="alert">
						<CircleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
						<p className="min-w-0 wrap-anywhere">{error}</p>
					</div>
				)}
				{!isLive && !isConnecting && choice && catalog && (
					<ProviderPicker choices={catalog.choices} choice={choice} onSelect={setChoice} />
				)}
			</div>

			<footer className="mt-4">
				{isLive ? (
					<div className="grid grid-cols-2 gap-3">
						<button type="button" className="control control-secondary" data-muted={view.muted} onClick={controller.toggleMute}>
							{view.muted ? <MicOff size={19} aria-hidden="true" /> : <Mic size={19} aria-hidden="true" />}
							{view.muted ? "Unmute" : "Mute"}
						</button>
						<button type="button" className="control control-end" onClick={controller.hangUp}>
							<PhoneOff size={19} aria-hidden="true" /> Hang up
						</button>
					</div>
				) : isConnecting ? (
					<button type="button" className="control control-secondary w-full" onClick={controller.hangUp}>
						<PhoneOff size={19} aria-hidden="true" /> Cancel join
					</button>
				) : configError ? (
					<button type="button" className="control control-secondary w-full" onClick={() => window.location.reload()}>Refresh</button>
				) : choice ? (
					<button type="button" className="control control-join w-full" onClick={() => controller.join(choice)}>
						<Phone size={19} aria-hidden="true" /> {view.phase === "idle" ? "Join call" : "Rejoin call"}
					</button>
				) : null}
				{choice && (
					<p className="mx-auto mt-3 text-center text-xs leading-relaxed text-[#a69bb8]">
						{isLive || isConnecting ? "Keep this tab open. Hanging up doesn’t stop Pi." : "Your microphone starts only when you join."}
					</p>
				)}
			</footer>
		</main>
	);
}

function describeCall(view: CallView) {
	switch (view.phase) {
		case "idle":
			return { status: "Ready", title: "Talk to Pi", detail: "A voice call with your running Pi session." };
		case "connecting":
			return {
				status: "Connecting",
				title: "Joining the call",
				detail: view.session ? "Connecting audio. Allow microphone access if Chrome asks." : "Connecting to your Pi session…",
			};
		case "live": {
			let detail = "Go ahead, Pi is listening.";
			if (view.speaking === "assistant") detail = "Pi is speaking";
			else if (view.muted) detail = "Your microphone is muted";
			else if (view.speaking === "user") detail = "You’re speaking";
			return { status: "Live", title: "On the call", detail };
		}
		case "ended":
			return { status: "Ended", title: "Call ended", detail: "Your Pi session is still running." };
		case "error":
			return { status: "Offline", title: "Not connected", detail: "You’re not on a call." };
	}
}

function CallTimer() {
	const [elapsedSeconds, setElapsedSeconds] = useState(0);
	useEffect(() => {
		const startedAt = performance.now();
		const timer = window.setInterval(() => setElapsedSeconds(Math.floor((performance.now() - startedAt) / 1000)), 250);
		return () => window.clearInterval(timer);
	}, []);

	const minutes = String(Math.floor(elapsedSeconds / 60)).padStart(2, "0");
	const seconds = String(elapsedSeconds % 60).padStart(2, "0");
	return <span role="timer" aria-label="Call duration" className="mt-3 font-mono text-xs tracking-[0.12em] text-[#c4b4e1] tabular-nums">{minutes}:{seconds}</span>;
}

function SessionCard({ session, connected }: { session: NonNullable<CallView["session"]>; connected: boolean }) {
	const activity = session.busy ? session.activity || "Working" : "Ready";
	return (
		<section aria-label="Pi session" className="surface flex items-center gap-3 px-3.5 py-3">
			<GitBranch size={17} className="shrink-0 text-[#b79ce5]" aria-hidden="true" />
			<div className="min-w-0 flex-1">
				<p className="truncate text-sm font-medium text-[#eae3f5]">{session.title || session.project || "Pi session"}</p>
				{session.project && session.title && session.project !== session.title && <p className="mt-0.5 truncate text-xs text-[#a69bb8]">{session.project}</p>}
			</div>
			{connected && (
				<div className="max-w-[40%] shrink-0 text-right text-xs text-[#c4b4e1]">
					<p className="truncate" title={activity}>{activity}</p>
					{session.discuss && <p className="mt-0.5 text-[#a69bb8]">Discuss mode</p>}
				</div>
			)}
		</section>
	);
}

function CaptionPanel({ captions, isLive }: { captions: CallView["captions"]; isLive: boolean }) {
	const list = useRef<HTMLDivElement>(null);
	const followLatest = useRef(true);
	useLayoutEffect(() => {
		if (list.current && followLatest.current) list.current.scrollTop = list.current.scrollHeight;
	}, [captions]);

	return (
		<section className="surface overflow-hidden" aria-labelledby="captions-title">
			<h2 id="captions-title" className="flex items-center gap-2 border-b border-[#322a40] px-3.5 py-2.5 text-xs font-semibold text-[#d6c8e9]">
				<Captions size={16} aria-hidden="true" /> {isLive ? "Live captions" : "Call captions"}
			</h2>
			<div ref={list} tabIndex={captions.length ? 0 : undefined} className="caption-list overflow-auto overscroll-contain px-3.5 py-2.5"
				onScroll={({ currentTarget }) => {
					followLatest.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 16;
				}}>
				{captions.length === 0 ? <p className="text-sm text-[#a69bb8]">What you and Pi say will appear here.</p> : (
					<ol className="flex flex-col gap-2.5">
						{captions.map((caption) => (
							<li key={caption.id} className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-baseline gap-2 text-sm leading-relaxed">
								<span className={caption.role === "user" ? "text-[#a69bb8]" : "text-[#c6aaff]"}>{caption.role === "user" ? "You" : "Pi"}</span>
								<span className="wrap-anywhere whitespace-pre-wrap text-[#e6ddf0]">{caption.text}</span>
							</li>
						))}
					</ol>
				)}
			</div>
		</section>
	);
}

function ProviderPicker({ choices, choice, onSelect }: {
	choices: VoiceChoice[];
	choice: VoiceChoice;
	onSelect: (choice: VoiceChoice) => void;
}) {
	return (
		<section className="surface px-3.5 py-3" aria-label="Before you join">
			<label className="flex items-center justify-between gap-2 text-xs text-[#c3b7d6]">
				Voice provider
				<select className="max-w-3/5 rounded-lg border border-[#493a60] bg-[#261f33] px-2 py-2 text-sm text-white"
					value={choice.provider} onChange={event => onSelect(choices[event.target.selectedIndex])}>
					{choices.map(c => <option key={c.provider} value={c.provider}>{providers[c.provider].label}</option>)}
				</select>
			</label>
			<p className="mt-1.5 text-right text-xs wrap-anywhere text-[#b8aec8]">{choice.model} · {choice.voice}</p>
			<div className="mt-3 flex gap-2.5 border-t border-[#383044] pt-3 text-xs leading-relaxed text-[#bfb2cf]">
				<ShieldCheck size={17} className="mt-px shrink-0 text-[#b79ce5]" aria-hidden="true" />
				<p>Joining shares audio, recent Pi messages, results and previous call excerpts with {providers[choice.provider].label}.
					Delegation saves both sides of the conversation in Pi and can trigger tools. API charges may apply.
					{choice.provider === "gemini-live" && " Google may use free-tier data to improve its products."}</p>
			</div>
		</section>
	);
}

async function loadCatalogAsync(): Promise<VoiceCatalog | { error: string }> {
	try {
		const response = await fetch("/providers", {
			method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
		});
		if (response.status === 403) return { error: "Open the Tailscale HTTPS address provided by Pi." };
		if (response.ok) return await response.json();
	} catch {
		// A stopped server can't provide its catalog.
	}
	return { error: "Couldn't load voice providers. Check the call server and your Tailscale connection." };
}
