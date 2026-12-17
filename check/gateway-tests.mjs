// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// Discord.naja's gateway (core/gateway.naja) against a fake Discord gateway that misbehaves on purpose (owner
// 2026-12-17: "tested hard"). Each case starts a test bot whose token picks what the fake gateway does, and checks
// that the bot ends up connected again or stopped with a clear message.
//   NAJA=<a Workbench naja.exe> node check/gateway-tests.mjs
// Needs the ws package (npm i in check/, not shipped in the extension).
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const ext = path.resolve(here, "..");
const naja = process.env.NAJA || "naja";
const BEAT = 300; // ms: the fake gateway's heartbeat interval, short so the tests are quick
const SLOW_BEAT = 5000; // ms: for "early", whose connections drop before their first heartbeat
let beatEvery = BEAT;
let mute = false;

// The fake gateway. token decides the case; log keeps what the bot did, per case.
async function gateway() {
	const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await new Promise((ok) => wss.on("listening", ok));
	const port = wss.address().port;
	const log = {}; // token -> [{conn, what}]
	const conns = {}; // token -> connections so far
	wss.on("connection", (ws) => {
		let token = null;
		let n = 0;
		const say = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
		const note = (what) => (log[token] ||= []).push({ conn: n, what, at: Date.now() });
		// "mute": the first connection opens and never says hello
		if (mute) mute = false;
		else say({ op: 10, d: { heartbeat_interval: beatEvery } });
		ws.on("message", (raw) => {
			let m;
			try {
				m = JSON.parse(String(raw));
			} catch {
				ws.close(4002, "decode error");
				return;
			}
			if (m.op === 2 || m.op === 6) {
				token = m.d.token;
				n = conns[token] = (conns[token] || 0) + 1;
				note(m.op === 2 ? "identify" : `resume ${m.d.session_id} ${m.d.seq}`);
				if (token === "bad") return ws.close(4004, "Authentication failed.");
				if (token === "nointent") return ws.close(4014, "Disallowed intent(s).");
				// three connections in a row drop before their first heartbeat
				if (token === "early" && n < 4) setTimeout(() => ws.terminate(), 50);
				if (m.op === 6) {
					if (token === "early") return say({ op: 0, t: "RESUMED", s: 3, d: {} });
					say({ op: 0, t: "RESUMED", s: 3, d: {} });
					say({ op: 0, t: "BACK", s: 4, d: { conn: n } });
					return;
				}
				say({ op: 0, t: "READY", s: 1, d: { session_id: `s-${token}`, resume_gateway_url: `ws://127.0.0.1:${port}`, user: { id: "1", username: "test" } } });
				say({ op: 0, t: "HELLO_TEST", s: 2, d: { conn: n } });
				if (n === 1) {
					if (token === "notjson") setTimeout(() => (ws.send("<html>oops</html>"), ws.send("5"), say({ op: 0, t: "BACK", s: 3, d: {} })), 50);
					if (token === "drop") setTimeout(() => ws.terminate(), 50);
					if (token === "reconnect") setTimeout(() => say({ op: 7, d: null }), 50);
					if (token === "invalid") setTimeout(() => say({ op: 9, d: false }), 50);
				}
				if (token === "invalid" && n === 2) say({ op: 0, t: "BACK", s: 3, d: { conn: n } });
				return;
			}
			if (m.op === 1) {
				note(`beat ${m.d}`);
				if (token === "noack" && n === 1) return; // never acknowledged: the bot must notice
				say({ op: 11 });
			}
		});
		ws.on("close", (code) => token && note(`closed ${code}`));
	});
	return { port, log, close: () => wss.close() };
}

// A test bot: the gateway module and a few prints. It ends itself after `seconds`.
function bot(dir, token, seconds) {
	fs.writeFileSync(path.join(dir, "main.naja"), `$use[core/gateway]
$let[done;no]
$function[handle;name;data]
  $print[event $get[name]]
  $if[$get[name] == "BACK"]
    $set[done;yes]
    $gateway.logOut
  $endif
$endfunction
$function[stopped;message]
  $set[done;yes]
  $print[stopped: $get[message]]
$endfunction
$gateway.connect[${token};513;$get[handle];$get[stopped]]
$after[${seconds}]
  $if[$get[done] == "no"]
    $print[timed out]
    $gateway.logOut
  $endif
$endafter
`);
}

function run(dir, port) {
	return new Promise((done) => {
		const p = spawn(naja, ["run", path.join(dir, "main.naja")], { cwd: dir, env: { ...process.env, DISCORD_NAJA_GATEWAY: `ws://127.0.0.1:${port}`, DISCORD_NAJA_HELLO: "1" } });
		let out = "";
		p.stdout.on("data", (d) => (out += d));
		p.stderr.on("data", (d) => (out += d));
		const kill = setTimeout(() => p.kill(), 20000);
		p.on("close", () => {
			clearTimeout(kill);
			done(out);
		});
	});
}

const cases = [
	// token, seconds, what the output must hold, what the gateway log must hold, what neither may hold
	["good", 1.5, ["event READY", "event HELLO_TEST"], ["identify", "beat 2"], ["stopped:"]],
	["bad", 3, ["stopped: Discord refused the token"], ["identify"], ["event READY"]],
	["nointent", 3, ["stopped: Discord refused an intent", "Message Content"], ["identify"], []],
	["drop", 6, ["event BACK"], ["identify", "resume s-drop 2"], ["timed out"]],
	["reconnect", 6, ["event BACK"], ["closed 4000", "resume s-reconnect 2"], ["timed out"]],
	["invalid", 8, ["event BACK"], ["identify"], ["resume", "timed out"]],
	["noack", 6, ["event BACK"], ["closed 4000", "resume s-noack 2"], ["timed out"]],
	// opens and never says hello: the bot closes it and tries again
	["mute", 8, ["event READY"], ["identify"], ["stopped:"]],
	// a message that is not JSON is skipped, and the next one is still heard
	["notjson", 3, ["event BACK", "skipped a message from Discord that it could not read"], ["identify"], ["N2", "timed out"]],
	// drops before the first heartbeat must not leave a second heartbeat running
	["early", 15, ["event RESUMED", "timed out"], ["resume s-early 2", "beat"], ["stopped:"]],
	// 900 logins already today: the bot stops instead of logging in again
	["capped", 3, ["stopped: The bot logged in 900 times"], [], ["event READY"]],
];

const g = await gateway();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dnaja-gw-"));
fs.cpSync(path.join(ext, "core"), path.join(root, "core"), { recursive: true });
let failed = 0;
for (const [token, seconds, outs, logs, nots] of cases) {
	beatEvery = token === "early" ? SLOW_BEAT : BEAT;
	mute = token === "mute";
	bot(root, token, seconds);
	const logins = path.join(root, ".discord-naja", "logins.json");
	fs.rmSync(logins, { force: true });
	const gwlog = path.join(root, ".discord-naja", "gateway.log");
	fs.rmSync(gwlog, { force: true });
	if (token === "capped") {
		fs.mkdirSync(path.dirname(logins), { recursive: true });
		const now = Date.now() / 1000;
		fs.writeFileSync(logins, JSON.stringify(Array.from({ length: 900 }, (_, i) => now - i)));
	}
	const out = await run(root, g.port);
	const log = (g.log[token] || []).map((l) => l.what).join("\n");
	const miss = [...outs.filter((w) => !out.includes(w)).map((w) => `output lacks "${w}"`), ...logs.filter((w) => !log.includes(w)).map((w) => `gateway saw no "${w}"`), ...(token === "capped" && log.includes("identify") ? ["identified anyway"] : []), ...nots.filter((w) => out.includes(w) || (w === "resume" && log.includes("resume"))).map((w) => `has "${w}"`)];
	if (token === "invalid" && (log.match(/identify/g) || []).length < 2) miss.push("did not identify again after op 9");
	if (token === "early") {
		const beats = (g.log[token] || []).filter((l) => l.conn === 4 && l.what.startsWith("beat")).map((l) => l.at);
		const gaps = beats.slice(1).map((t, i) => t - beats[i]);
		if (!gaps.length) miss.push("too few heartbeats to measure");
		if (gaps.some((ms) => ms < SLOW_BEAT - 500)) miss.push(`heartbeats ${gaps.join(", ")} ms apart, not ${SLOW_BEAT}`);
	}
	// the bot's own log says why it reconnected
	const said = fs.existsSync(gwlog) ? fs.readFileSync(gwlog, "utf8") : "";
	const want = { drop: ["ready (new session)", "closed:", "resumed"], reconnect: ["op 7"], invalid: ["op 9"], mute: ["closed: 4000 Discord did not say hello"], notjson: ["skipped a message that is not JSON (17 letters)"] }[token] || [];
	for (const w of want) if (!said.includes(w)) miss.push(`gateway.log lacks "${w}"`);
	console.log(`${miss.length ? "FAIL" : "ok  "} ${token}${miss.length ? `: ${miss.join("; ")}\n--- output:\n${out}--- gateway:\n${log}` : ""}`);
	if (miss.length) failed++;
}
g.close();
fs.rmSync(root, { recursive: true, force: true });
console.log(`gateway tests: ${cases.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
