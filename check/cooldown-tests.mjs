// Copyright (c) 2026 MENZEEKO. Licensed under the Apache License 2.0 (see LICENSE).
// Cooldowns against a fake Discord: times like 24h, the words for what is left, and a restart in the middle.
//   NAJA=<a Workbench naja.exe> node check/cooldown-tests.mjs
import { WebSocketServer } from "ws";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ext = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const said = [], other = [];
const rest = http.createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d));
	req.on("end", () => {
		if (req.method !== "POST" && req.method !== "PUT") other.push([req.method, req.url, body ? JSON.parse(body) : null, Date.now()]);
		if (req.method === "POST" && body) said.push(JSON.parse(body).content);
		res.writeHead(200, { "content-type": "application/json" });
		res.end(req.method === "PUT" ? body : JSON.stringify({ id: "s" + said.length, name: "x", owner_id: "9", roles: [] }));
	});
});
await new Promise((r) => rest.listen(0, "127.0.0.1", r));
let send = [];
const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await new Promise((r) => wss.on("listening", r));
const gw = `ws://127.0.0.1:${wss.address().port}`;
wss.on("connection", (ws) => {
	const say = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
	say({ op: 10, d: { heartbeat_interval: 1500 } });
	let s = 0;
	ws.on("message", (m) => {
		const op = JSON.parse(m).op;
		if (op === 1) say({ op: 11 });
		if (op !== 2) return;
		say({ op: 0, t: "READY", s: ++s, d: { v: 10, session_id: "s1", resume_gateway_url: gw, user: { id: "999", username: "TestBot", bot: true }, application: { id: "555" }, guilds: [{ id: "g1" }] } });
		send.forEach(([who, text], i) => setTimeout(() => say({ op: 0, t: "MESSAGE_CREATE", s: ++s, d: { id: "m" + s, channel_id: "c1", guild_id: "g1", content: text, author: { id: who, username: "p" + who }, member: { roles: [] } } }), 300 + i * 250));
	});
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dnaja-cool-"));
const put = (f, t) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), t));
for (const f of ["main.naja", "extension.nail", "core"]) fs.cpSync(path.join(ext, f), path.join(dir, "modules", "discord", f), { recursive: true });
put("config.NAIL", 'name: "cool"\nmain: "main.naja"\nextensions:\n  discord: on\nvariables:\n  coins: 0\n');
put("main.naja", "$botStart[$env[DISCORD_TOKEN]]\n$after[5]\n  $exit\n$endafter\n");
// the command in the guide "Coming from BDFD"
put("commands/daily.naja", "$prefix[daily]\n$cooldown[24h;You already got your coins today.]\n$setUserVar[coins;$sum[$getUserVar[coins];100]]\n$say[You got 100 coins! You now have $getUserVar[coins].]\n");
put("commands/old.naja", "$prefix[old]\n$cooldown[86400]\n$say[old ok]\n");
put("commands/mix.naja", "$prefix[mix]\n$cooldown[1h 30m]\n$say[mix ok]\n");
put("commands/short.naja", "$prefix[short]\n$cooldown[30s]\n$say[short ok]\n");
put("commands/all.naja", "$prefix[all]\n$serverCooldown[2d]\n$say[all ok]\n");
put("commands/bad.naja", "$prefix[bad]\n$cooldown[soon]\n$say[bad ok]\n");
put("commands/quiet.naja", "$prefix[quiet]\n$timeout[222;10m]\n$timeout[333;60]\n$say[quiet ok]\n$deleteAfter[0.2s]\n");
put("commands/days.naja", "$prefix[days]\n$cooldown[3d]\n$say[days ok]\n");

async function run(list) {
	send = list;
	said.length = 0;
	let out = "";
	const p = spawn(process.env.NAJA || "naja", ["run", "main.naja"], { cwd: dir, env: { ...process.env, DISCORD_TOKEN: "test-token", DISCORD_NAJA_GATEWAY: gw, DISCORD_NAJA_API: `http://127.0.0.1:${rest.address().port}` } });
	p.stdout.on("data", (d) => (out += d)), p.stderr.on("data", (d) => (out += d));
	const late = setTimeout(() => p.kill(), 15000);
	await new Promise((r) => p.on("close", r));
	clearTimeout(late);
	return { out, said: [...said] };
}
let failed = 0, n = 0;
const check = (name, ok, extra) => (n++, ok || failed++, console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + JSON.stringify(extra)}`));

const a = await run([["1", "!daily"], ["1", "!daily"], ["2", "!daily"], ["1", "!old"], ["1", "!old"], ["1", "!mix"], ["1", "!mix"], ["1", "!short"], ["1", "!short"], ["1", "!all"], ["2", "!all"], ["1", "!bad"], ["1", "!days"], ["1", "!days"], ["1", "!quiet"]]);
const until = (id) => { const c = other.find((x) => x[0] === "PATCH" && x[1].endsWith("/members/" + id)); return c ? Math.round((Date.parse(c[2].communication_disabled_until) - c[3]) / 1000) : null; };
check("$timeout takes 10m, and a plain number is seconds", Math.abs(until(222) - 600) < 3 && Math.abs(until(333) - 60) < 3, [until(222), until(333)]);
check("$deleteAfter takes 0.2s", other.some((x) => x[0] === "DELETE" && x[1].includes("/messages/")), other);
const has = (r, t) => r.said.includes(t);
check("24h: the first use works, the second is told", has(a, "You got 100 coins! You now have 100.") && has(a, "You already got your coins today."), a);
check("each person has a cooldown of their own", a.said.filter((x) => x === "You got 100 coins! You now have 100.").length === 2, a.said);
check("a plain number is seconds, and a day is said in hours", has(a, "old ok") && has(a, "Wait 24 more hours before using this again."), a.said);
check("1h 30m is said in minutes", has(a, "mix ok") && has(a, "Wait 90 more minutes before using this again."), a.said);
check("30s is said in seconds", has(a, "short ok") && a.said.some((x) => /^Wait (29|30) more seconds before using this again\.$/.test(x)), a.said);
check("3d is said in days", has(a, "days ok") && has(a, "Wait 3 more days before using this again."), a.said);
check("$serverCooldown stops everyone", has(a, "all ok") && has(a, "This command can be used again in 2 days."), a.said);
check("a time that is not one is named", !has(a, "bad ok") && a.out.includes("soon is not a length of time."), a.out);
const file = path.join(dir, ".discord-naja", "cooldowns.json");
const kept = fs.existsSync(file) ? Object.keys(JSON.parse(fs.readFileSync(file, "utf8"))) : [];
check("cooldowns of a minute or more are saved", kept.length >= 6, kept);
const b = await run([["1", "!daily"], ["1", "!mix"], ["2", "!all"], ["3", "!daily"]]);
check("after a restart the cooldowns still hold", has(b, "You already got your coins today.") && !has(b, "mix ok") && !has(b, "all ok"), b);
check("after a restart a new person can still use it", has(b, "You got 100 coins! You now have 100."), b);
fs.writeFileSync(file, "{broken");
const c = await run([["1", "!mix"]]);
check("a damaged file is said, and the bot still starts", has(c, "mix ok") && c.out.includes("could not read .discord-naja/cooldowns.json"), c);
console.log(`${n - failed} of ${n} passed`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
